"use client";

import Link from "next/link";
import { MainLayout } from "@/components/MainLayout";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/workspace/empty-state";
import { LoadingState } from "@/components/workspace/loading-state";
import { PageHeader } from "@/components/workspace/page-header";
import { StatusBadge } from "@/components/workspace/status-badge";
import {
  AlertCircle,
  BookOpenCheck,
  LayoutGrid, List, Archive,
  CheckCircle2,
  Database,
  FileArchive,
  FolderOpen,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  Settings2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiBaseUrl, parseJsonText } from "@/lib/api";
import { useLanguage } from "@/components/language-provider";

interface CompatibleModel {
  id: string;
  label: string;
  task: string;
  ready: boolean;
  reason: string;
  dataset_task?: string;
  required_annotations?: string[];
  accepted_canonical_formats?: string[];
  train_export_format?: string;
}

interface ExportCacheEntry {
  model?: string;
  export_format?: string;
  fingerprint?: string;
  path?: string;
  created_at?: number;
}

interface AnnotationStats {
  images?: number;
  classes?: number | null;
  yolo_boxes?: number;
  yolo_polygons?: number;
  coco_boxes?: number;
  coco_masks?: number;
  semantic_masks?: number;
}

interface ImportProfile {
  tasks: string[];
  formats: string[];
  classes: string[];
  classes_known?: boolean;
  image_count: number;
  source_format: string;
  dataset_task?: string;
  dataset_tasks?: string[];
  canonical_task: string;
  canonical_format?: string;
  normalized_formats: string[];
  annotation_stats: AnnotationStats;
  conversion_warnings?: string[];
  warnings?: string[];
  errors?: string[];
  ready_models?: CompatibleModel[];
  compatible_models?: CompatibleModel[];
  export_cache?: ExportCacheEntry[];
}

interface Dataset {
  id: string;
  name: string;
  collectionId?: string | null;
  collectionName?: string | null;
  version?: number | null;
  images: number;
  classes: string[];
  classesKnown?: boolean;
  createdAt: string;
  size: string;
  tasks: string[];
  formats: string[];
  warnings?: string[];
  sourceFormat?: string;
  datasetTask?: string;
  datasetTasks?: string[];
  canonicalTask?: string;
  canonicalFormat?: string;
  normalizedFormats?: string[];
  annotationStats?: AnnotationStats;
  conversionWarnings?: string[];
  readyModels?: CompatibleModel[];
  compatibleModels?: CompatibleModel[];
  exportCache?: ExportCacheEntry[];
}

interface DatasetTagPreference {
  tasks: string[];
  models: string[];
}

const DATASET_TAGS_STORAGE_KEY = "ailab.dataset-display-tags.v1";

function datasetClassNames(dataset: Dataset) {
  return dataset.classes;
}

const API_URL = apiBaseUrl();
const MAX_DATASET_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const UPLOAD_IDLE_TIMEOUT_MS = 60_000;

function formatLabel(value?: string) {
  return value ? value.replaceAll("_", " ") : "unknown";
}

function taskTagOptions(dataset: Dataset) {
  const options = [
    ...defaultDatasetTags(dataset).tasks,
    ...(dataset.compatibleModels ?? []).map((model) => model.dataset_task ?? model.task),
  ];
  return [...new Set(options)].map((id) => ({ id, label: formatLabel(id) }));
}

function modelTagOptions(dataset: Dataset) {
  return [...new Map((dataset.compatibleModels ?? dataset.readyModels ?? []).map((model) => [model.id, { id: model.id, label: model.label }])).values()];
}

function defaultDatasetTags(dataset: Dataset): DatasetTagPreference {
  const task = dataset.datasetTask ?? dataset.canonicalTask;
  return {
    tasks: task ? [task] : [],
    models: (dataset.readyModels ?? []).map((model) => model.id),
  };
}

function displayModelTags(dataset: Dataset, preference?: DatasetTagPreference) {
  const labels = new Map(modelTagOptions(dataset).map((model) => [model.id, model.label]));
  return (preference ?? defaultDatasetTags(dataset)).models.map((id) => ({ id, label: labels.get(id) ?? id }));
}

function normalizeUploadMessage(message: string) {
  const sentences = message
    .split(/(?<=\.)\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (sentences.length === 0) return message;

  const seen = new Set<string>();
  const unique = sentences.filter((sentence) => {
    if (seen.has(sentence)) return false;
    seen.add(sentence);
    return true;
  });

  const normalized = unique.slice(0, 4).join(" ");
  const omitted = unique.length - 4;
  return omitted > 0 ? `${normalized} ${omitted} more issues were omitted.` : normalized;
}

export default function DatasetPage() {
  return <MainLayout><DatasetWorkspace /></MainLayout>;
}

type PendingImport = { id: string; name: string; canCancel: boolean };

function DatasetWorkspace() {
  const { t, language } = useLanguage();
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [pendingImports, setPendingImports] = useState<PendingImport[]>([]);
  const [discard, setDiscard] = useState<PendingImport | null>(null);
  const [recovering, setRecovering] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState<"uploading" | "inspecting" | "importing">("uploading");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState<
    "idle" | "uploading" | "success" | "error"
  >("idle");
  const [uploadMessage, setUploadMessage] = useState("");
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingUploadToken, setPendingUploadToken] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const [importPreview, setImportPreview] = useState<{ datasetName: string; profile: ImportProfile } | null>(null);
  const [collectionChoice, setCollectionChoice] = useState("new");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const th = language === "th";
  const [uploadOpen,setUploadOpen] = useState(false);
  const [grid,setGrid] = useState(false);
  const [search,setSearch] = useState("");
  const [kind,setKind] = useState("");
  const [ids,setIds] = useState<string[]>([]);
  const shown = datasets.filter(d => (!kind || taskTagOptions(d).some(o=>o.id === kind)) &&
    [d.name,d.collectionName,...d.classes].some(v=>v?.toLowerCase().includes(search.trim().toLowerCase())));
  const selected = shown.filter(d=>ids.includes(d.id));
  const [targets,setTargets] = useState<Dataset[]>([]);
  const [impact,setImpact] = useState<number[] | null>(null);
  const [deleting,setDeleting] = useState(false);
  const deleteRequest = useRef(0);
  const [classDialog, setClassDialog] = useState<{ name: string; classes: string[] } | null>(null);
  const [tagDialog, setTagDialog] = useState<Dataset | null>(null);
  const [tagPreferences, setTagPreferences] = useState<Record<string, DatasetTagPreference>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadRequestRef = useRef<XMLHttpRequest | null>(null);
  const pendingUploadTokenRef = useRef<string | null>(null);
  const isImportingRef = useRef(false);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const setStagedToken = useCallback((token: string | null) => {
    pendingUploadTokenRef.current = token;
    setPendingUploadToken(token);
  }, []);

  useEffect(() => () => {
    deleteRequest.current++;
    uploadRequestRef.current?.abort();
    const token = pendingUploadTokenRef.current;
    if (token && !isImportingRef.current) {
      void fetch(`${API_URL}/api/datasets/staged-uploads/${encodeURIComponent(token)}`, {
        method: "DELETE",
        keepalive: true,
      }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(DATASET_TAGS_STORAGE_KEY) ?? "{}");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Restore browser-only preferences after hydration.
      if (stored && typeof stored === "object") setTagPreferences(stored);
    } catch {
      localStorage.removeItem(DATASET_TAGS_STORAGE_KEY);
    }
  }, []);

  const saveTagPreferences = (next: Record<string, DatasetTagPreference>) => {
    setTagPreferences(next);
    localStorage.setItem(DATASET_TAGS_STORAGE_KEY, JSON.stringify(next));
  };

  const toggleDisplayTag = (kind: keyof DatasetTagPreference, value: string) => {
    if (!tagDialog) return;
    const current = tagPreferences[tagDialog.id] ?? defaultDatasetTags(tagDialog);
    const values = current[kind].includes(value)
      ? current[kind].filter((item) => item !== value)
      : [...current[kind], value];
    saveTagPreferences({ ...tagPreferences, [tagDialog.id]: { ...current, [kind]: values } });
  };

  const resetDisplayTags = () => {
    if (!tagDialog) return;
    const next = { ...tagPreferences };
    delete next[tagDialog.id];
    saveTagPreferences(next);
  };

  const fetchDatasets = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/datasets?includePending=true`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) {
        throw new Error(`Dataset service returned ${response.status}`);
      }
      setDatasets(data.datasets ?? []);
      setPendingImports(data.pendingImports ?? []);
      setLoadError("");
    } catch (error) {
      console.error("Failed to fetch datasets:", error);
      setDatasets([]);
      setPendingImports([]);
      setLoadError(
        `Dataset service unavailable. ${tRef.current("common.backendReachable")}`,
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Start the initial dataset request and loading state.
    fetchDatasets();
  }, [fetchDatasets]);

  const sendDatasetZip = async <T,>(file: File, endpoint: string, failureLabel: string) => {
    const formData = new FormData();
    formData.append("file", file);
    const xhr = new XMLHttpRequest();
    uploadRequestRef.current = xhr;

    return new Promise<T>((resolve, reject) => {
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      let stalled = false;
      let lastUploadedBytes = 0;
      const clearIdleTimer = () => clearTimeout(idleTimer);
      const resetIdleTimer = () => {
        clearIdleTimer();
        idleTimer = setTimeout(() => {
          stalled = true;
          xhr.abort();
        }, UPLOAD_IDLE_TIMEOUT_MS);
      };
      xhr.upload.addEventListener("progress", (event) => {
        if (event.loaded > lastUploadedBytes) {
          lastUploadedBytes = event.loaded;
          resetIdleTimer();
        }
        if (event.lengthComputable) {
          setUploadProgress(Math.round((event.loaded / event.total) * 100));
        }
      });
      xhr.upload.addEventListener("load", () => {
        clearIdleTimer();
        setUploadStage("inspecting");
        setUploadMessage(t("dataset.upload.inspecting").replace("{name}", file.name));
      });
      xhr.addEventListener("readystatechange", () => {
        if (xhr.readyState >= 2 && xhr.status === 413) {
          reject(new Error(t("dataset.upload.tooLargeProxy")));
          xhr.abort();
        }
      });
      xhr.addEventListener("load", () => {
        try {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parseJsonText(xhr.responseText, `${failureLabel} returned an invalid response`));
          } else if (xhr.status === 413) {
            reject(new Error(t("dataset.upload.tooLargeProxy")));
          } else {
            const data = parseJsonText<{ detail?: string }>(
              xhr.responseText || "{}",
              `${failureLabel} failed with status ${xhr.status}`,
            );
            reject(new Error(data.detail || `${failureLabel} failed with status ${xhr.status}`));
          }
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
      xhr.addEventListener("error", () => reject(new Error(t("dataset.upload.networkError"))));
      xhr.addEventListener("abort", () => reject(new Error(t(stalled ? "dataset.upload.stalled" : "dataset.upload.cancelled"))));
      xhr.addEventListener("loadend", () => {
        clearIdleTimer();
        if (uploadRequestRef.current === xhr) uploadRequestRef.current = null;
      });
      try {
        xhr.open("POST", `${API_URL}${endpoint}`);
        resetIdleTimer();
        xhr.send(formData);
      } catch (error) {
        clearIdleTimer();
        if (uploadRequestRef.current === xhr) uploadRequestRef.current = null;
        reject(error);
      }
    });
  };

  const discardStagedUpload = useCallback(async (token: string): Promise<boolean> => {
    try {
      const response = await fetch(`${API_URL}/api/datasets/staged-uploads/${encodeURIComponent(token)}`, {
        method: "DELETE",
      });
      if (response.ok || response.status === 404) {
        return true;
      }
      if (response.status === 409) {
        await fetchDatasets();
        return true;
      }
    } catch {
      // Keep the preview and token so a failed request can be retried.
    }
    setUploadMessage(language === "th" ? "ล้างไฟล์ชั่วคราวไม่สำเร็จ กรุณาลองใหม่" : "Could not clear the staged upload. Please retry.");
    return false;
  }, [fetchDatasets, language]);

  const clearStagedUpload = async () => {
    if (isUploading || isClearing) return;
    const token = pendingUploadTokenRef.current;
    setIsClearing(true);
    try {
      if (token) {
        const cleared = await discardStagedUpload(token);
        if (!cleared) {
          setUploadStatus("error");
          return;
        }
      }
      setPendingFile(null);
      setStagedToken(null);
      setImportPreview(null);
      setUploadStatus("idle");
      setUploadMessage("");
      setUploadProgress(0);
    } finally {
      setIsClearing(false);
    }
  };

  const inspectFile = async (file: File) => {
    if (isUploading || isClearing) return;
    const previousToken = pendingUploadTokenRef.current;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setUploadStatus("error");
      setUploadMessage("Please upload a .zip dataset.");
      return;
    }

    if (file.size > MAX_DATASET_UPLOAD_BYTES) {
      setUploadStatus("error");
      setUploadMessage(t("dataset.upload.tooLargeApp"));
      return;
    }

    setIsUploading(true);
    setUploadStage("uploading");
    setUploadStatus("uploading");
    setUploadProgress(0);
    setUploadMessage(t("dataset.upload.uploading").replace("{name}", file.name));

    if (previousToken) {
      const discarded = await discardStagedUpload(previousToken);
      if (!discarded) {
        setIsUploading(false);
        setUploadStatus("error");
        return;
      }
      setStagedToken(null);
    }

    setPendingFile(file);
    setImportPreview(null);

    try {
      const result = await sendDatasetZip<{ dataset_name: string; profile: ImportProfile; uploadToken: string }>(
        file,
        "/api/datasets/inspect-upload",
        "Dataset inspection",
      );
      setImportPreview({ datasetName: result.dataset_name, profile: result.profile });
      const matches = new Map(datasets.filter((dataset) => dataset.collectionId && dataset.collectionName === result.dataset_name)
        .map((dataset) => [dataset.collectionId!, dataset.collectionName!]));
      setCollectionChoice(matches.size === 1 ? [...matches.keys()][0] : "new");
      setStagedToken(result.uploadToken);
      setUploadStatus("success");
      setUploadProgress(100);
      setUploadMessage(`${result.dataset_name} is ready to import.`);
    } catch (error) {
      setPendingFile(null);
      setStagedToken(null);
      setUploadStatus("error");
      setUploadMessage(normalizeUploadMessage(error instanceof Error ? error.message : "Inspection failed"));
    } finally {
      setIsUploading(false);
    }
  };

  const importFile = async () => {
    if (!pendingFile || !pendingUploadToken || isClearing) return;
    isImportingRef.current = true;
    setIsUploading(true);
    setUploadStage("importing");
    setUploadStatus("uploading");
    setUploadProgress(0);
    setUploadMessage(`Importing ${pendingFile.name}...`);

    try {
      const response = await fetch(`${API_URL}/api/datasets/import`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ uploadToken: pendingUploadToken, collectionId: collectionChoice === "new" ? null : collectionChoice }),
      });
      const result = parseJsonText<{ dataset_name?: string; tasks?: string[]; detail?: string }>(
        await response.text(), "Dataset import returned an invalid response",
      );
      if (!response.ok || !result.dataset_name) throw new Error(result.detail || `Dataset import failed with status ${response.status}`);
      setUploadStatus("success");
      setUploadProgress(100);
      setUploadMessage(
        `${result.dataset_name} imported. Detected: ${(result.tasks ?? []).join(", ") || "dataset"}`,
      );
      setPendingFile(null);
      setStagedToken(null);
      setImportPreview(null);
      await fetchDatasets();
      setTimeout(() => {
        setUploadStatus("idle");
        setUploadMessage("");
        setUploadProgress(0);
      }, 2600);
    } catch (error) {
      setUploadStatus("error");
      setUploadMessage(normalizeUploadMessage(error instanceof Error ? error.message : "Import failed"));
    } finally {
      isImportingRef.current = false;
      setIsUploading(false);
    }
  };

  const recoverImport = async (item: PendingImport, cancel = false) => {
    setDiscard(null);
    setRecovering(item.id);
    setRecoveryError("");
    try {
      const response = cancel
        ? await fetch(`${API_URL}/api/datasets/imports/${item.id}`, { method: "DELETE" })
        : await fetch(`${API_URL}/api/datasets/import`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ importId: item.id }),
          });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(typeof result?.detail === "string" ? result.detail : "");
      }
    } catch (error) {
      setRecoveryError((error instanceof Error && error.message) ||
        (language === "th" ? "ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง" : "Could not update this import. Please retry."));
    } finally {
      await fetchDatasets();
      setRecovering(null);
    }
  };

  async function prepareDelete(items: Dataset[]) {
    const request = ++deleteRequest.current;
    setTargets(items);
    setDeleteError("");
    setImpact(null);
    const counts = [];
    for (const item of items) {
      if (request !== deleteRequest.current) return;
      try {
        const response = await fetch(`${API_URL}/api/datasets/${encodeURIComponent(item.name)}/impact`,{cache:"no-store"});
        const data = await response.json();
        if (!response.ok || data.activeCount !== 0 || !Number.isInteger(data.runCount)) {
          throw new Error(data.activeCount ? (th ? "มีงานกำลังใช้งานอยู่" : "Active jobs") : "");
        }
        counts.push(data.runCount);
      } catch (error) {
        if (request === deleteRequest.current) setDeleteError(item.name + ": " + (error instanceof Error && error.message || (th ? "ตรวจสอบไม่ได้" : "Could not verify usage")));
        return;
      }
    }
    if (request === deleteRequest.current) setImpact(counts);
  }
  async function removeSelected() {
    if (!impact || deleting) return;
    setDeleting(true);
    const request = deleteRequest.current;
    for (const item of targets) {
      if (request !== deleteRequest.current) return;
      try {
        const response = await fetch(`${API_URL}/api/datasets/${encodeURIComponent(item.name)}`,{method:"DELETE"});
        if (!response.ok || (await response.json()).status !== "success") throw new Error();
        setIds(prev=>prev.filter(id=>id!==item.id));
      } catch {
        setDeleteError(item.name + (th ? ": ยืนยันผลลบไม่ได้ หยุดรายการถัดไปแล้ว" : ": Delete not confirmed. Remaining deletions stopped."));
        break;
      }
    }
    if (request !== deleteRequest.current) return;
    await fetchDatasets();
    setTargets([]);
    setDeleting(false);
  }

  const jsonError = uploadStatus === 'error' ? uploadMessage.match(/Could not read COCO annotation file '([^']+)'\. Check that the JSON is valid:/) : null;

  return (
    <>
      <div className="space-y-6">
        <PageHeader
          title={th ? "ชุดข้อมูล" : "Dataset Management"}
          description={t("dataset.header.description")}
          actions={
            <>
              <Button onClick={()=>setUploadOpen(true)}><Upload/>{th ? "อัปโหลดชุดข้อมูล" : "Upload dataset"}</Button>
              <Button asChild variant="outline">
                <Link href="/guide?tab=datasets">
                  <BookOpenCheck className="h-4 w-4" />
                  {th?"รูปแบบข้อมูล":"Dataset layouts"}
                </Link>
              </Button>
              <Button size="icon" title={th?"รีเฟรช":"Refresh"} variant="outline" onClick={fetchDatasets} disabled={isLoading}>
                <RefreshCw className={isLoading ? "animate-spin" : ""} />
              </Button>
            </>
          }
        />

        {recoveryError && <p role="alert" className="break-words text-sm text-destructive">{recoveryError}</p>}
        {pendingImports.length > 0 && (
          <section className="space-y-2 border-b pb-4">
            <h2 className="font-semibold">{language === "th" ? "นำเข้ายังไม่เสร็จ" : "Unfinished imports"}</h2>
            {pendingImports.map(item => (
              <div key={item.id} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-auto break-all text-sm">{item.name}</span>
                <Button size="sm" disabled={isUploading || !!recovering} onClick={() => recoverImport(item)}>
                  <RotateCcw className={recovering === item.id ? "animate-spin" : ""} />
                  {language === "th" ? "นำเข้าต่อ" : "Resume import"}
                </Button>
                {item.canCancel && <Button variant="outline" size="sm" disabled={isUploading || !!recovering} onClick={() => setDiscard(item)}>
                  <X />{language === "th" ? "ยกเลิกการนำเข้า" : "Cancel import"}
                </Button>}
              </div>
            ))}
          </section>
        )}
        <Dialog open={!!discard} onOpenChange={open => { if (!open) setDiscard(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{language === "th" ? "ยกเลิกการนำเข้า?" : "Cancel import?"}</DialogTitle>
              <DialogDescription className="break-all">{discard?.name}</DialogDescription>
            </DialogHeader>
            <p className="text-sm">{language === "th" ? "ไฟล์ชั่วคราวจะถูกลบ หากต้องการนำเข้าอีกครั้งต้องอัปโหลด ZIP ใหม่ เวอร์ชันก่อนหน้าจะไม่ถูกลบ" : "Temporary files will be removed. You will need to upload the ZIP again. Previous versions are unaffected."}</p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDiscard(null)}>{language === "th" ? "กลับ" : "Back"}</Button>
              <Button variant="destructive" onClick={() => discard && recoverImport(discard, true)}>{language === "th" ? "ยืนยันการยกเลิก" : "Confirm cancellation"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={uploadOpen} onOpenChange={open=>{if (!isUploading && !isClearing) setUploadOpen(open)}}>
          <DialogContent showCloseButton={!isUploading && !isClearing} className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl" aria-describedby={undefined}>
          <DialogTitle>{th ? "นำเข้าชุดข้อมูล" : "Import dataset"}</DialogTitle>
        <section className="grid gap-4 [&_[data-slot=card]]:border-0 [&_[data-slot=card]]:shadow-none [&_[data-slot=card-content]]:px-1 [&_[data-slot=card-header]]:px-1 xl:grid-cols-[1.1fr_.9fr]">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap gap-2">
                <StatusBadge tone={uploadStatus === "error" ? "danger" : "neutral"}>
                  {th?"อัปโหลด ZIP":"ZIP upload"}
                </StatusBadge>
                <Badge variant="secondary">{th?"ตรวจรูปแบบ":"Format detection"}</Badge>
              </div>
              <CardTitle className="flex items-center gap-2">
                <Upload className="h-5 w-5" />
                {th?"อัปโหลดชุดข้อมูล":"Upload Dataset"}
              </CardTitle>
              <CardDescription>
                {t("dataset.upload.description")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip"
                disabled={isUploading || isClearing}
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) inspectFile(file);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
              />
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setIsDragging(false);
                  if (isUploading || isClearing) return;
                  const file = event.dataTransfer.files?.[0];
                  if (file) inspectFile(file);
                }}
                onClick={() => !isUploading && !isClearing && fileInputRef.current?.click()}
                className={`cursor-pointer rounded-lg border border-dashed p-8 text-center transition-colors sm:p-10 ${
                  isDragging
                    ? "border-foreground bg-accent"
                    : "border-border bg-background/70 hover:bg-accent/70"
                }`}
              >
                <div className="flex flex-col items-center">
                  {uploadStatus === "uploading" ? (
                    <>
                      <Archive className="mb-4 h-10 w-10 animate-pulse text-muted-foreground" />
                      <StatusBadge tone="warning">{t("dataset.upload.working")}</StatusBadge>
                      <p className="mt-3 font-medium">{uploadMessage}</p>
                      {uploadStage === "uploading" && (
                        <div className="mt-4 w-full max-w-sm">
                          <Progress value={uploadProgress} className="h-2" />
                          <p className="mt-2 text-sm text-muted-foreground">{uploadProgress}%</p>
                          <p className="mt-1 text-xs text-muted-foreground">{t("dataset.upload.stallHint")}</p>
                        </div>
                      )}
                      {uploadStage === "uploading" && (
                        <Button variant="outline" size="sm" className="mt-4" onClick={(event) => {
                          event.stopPropagation();
                          uploadRequestRef.current?.abort();
                        }}>
                          <X className="h-4 w-4" />
                          {t("dataset.upload.cancel")}
                        </Button>
                      )}
                    </>
                  ) : uploadStatus === "success" ? (
                    <>
                      <CheckCircle2 className="mb-4 h-10 w-10 text-emerald-500" />
                      <StatusBadge tone="success">{th?"พร้อม":"Ready"}</StatusBadge>
                      <p className="mt-3 max-w-lg font-medium">{uploadMessage}</p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-4"
                        onClick={(event) => {
                          event.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                      >
                        <Upload className="h-4 w-4" />
                        Choose another ZIP
                      </Button>
                    </>
                  ) : uploadStatus === "error" ? (
                    <>
                      <AlertCircle className="mb-4 h-10 w-10 text-red-500" />
                      <StatusBadge tone="danger">{t("dataset.upload.failed")}</StatusBadge>
                      <p role="alert" className="mt-3 max-h-40 max-w-lg overflow-y-auto whitespace-pre-wrap break-words px-1 text-sm font-medium leading-relaxed sm:text-base">
                        {jsonError ? (language === 'th' ? `ไฟล์ ${jsonError[1]} ไม่ใช่ JSON ที่ถูกต้อง กรุณาตรวจสอบไฟล์ annotation แล้วลองใหม่` : `The annotation file ${jsonError[1]} is not valid JSON. Check the file and try again.`) : uploadMessage}
                      </p>
                      {jsonError && <details className="mt-2 max-w-lg text-left text-xs text-muted-foreground" onClick={(event) => event.stopPropagation()}><summary className="cursor-pointer">{language === 'th' ? 'รายละเอียดทางเทคนิค' : 'Technical details'}</summary><p className="mt-2 break-words">{uploadMessage}</p></details>}
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-4"
                        onClick={(event) => {
                          event.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                      >
                        <Upload className="h-4 w-4" />
                        {t("dataset.upload.chooseAnother")}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Upload className="mb-4 h-10 w-10 text-muted-foreground" />
                      <p className="font-medium">{th?"วางไฟล์ ZIP ที่นี่":"Drop a dataset ZIP here"}</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {t("dataset.drop.hint")}
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-4"
                        onClick={(event) => {
                          event.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                      >
                        <FolderOpen className="h-4 w-4" />
                        {th?"เลือก ZIP":"Select ZIP"}
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{th?"ตรวจสอบก่อนนำเข้า":"Import Preview"}</CardTitle>
              <CardDescription>
                {importPreview ? importPreview.datasetName : t("dataset.preview.empty")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {importPreview ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border border-border bg-background/70 p-3">
                      <p className="text-xs font-medium uppercase text-muted-foreground">{th?"ต้นทาง":"Source"}</p>
                      <p className="mt-1 text-sm font-semibold">{formatLabel(importPreview.profile.source_format)}</p>
                    </div>
                    <div className="rounded-lg border border-border bg-background/70 p-3">
                      <p className="text-xs font-medium uppercase text-muted-foreground">{th?"กลุ่มงาน":"Task group"}</p>
                      <p className="mt-1 text-sm font-semibold">{formatLabel(importPreview.profile.dataset_task ?? importPreview.profile.canonical_task)}</p>
                    </div>
                    <div className="rounded-lg border border-border bg-background/70 p-3">
                      <p className="text-xs font-medium uppercase text-muted-foreground">{th?"รูปแบบนำเข้า":"Canonical"}</p>
                      <p className="mt-1 text-sm font-semibold">{formatLabel(importPreview.profile.canonical_format)}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(importPreview.profile.dataset_tasks ?? []).map((task) => (
                      <StatusBadge key={task}>{formatLabel(task)}</StatusBadge>
                    ))}
                    {importPreview.profile.normalized_formats.map((format) => (
                      <Badge key={format} variant="secondary">
                        {format}
                      </Badge>
                    ))}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <StatusBadge>{importPreview.profile.image_count.toLocaleString()} images</StatusBadge>
                    <StatusBadge>{importPreview.profile.classes_known === false
                      ? (language === "th" ? "ยังไม่ทราบจำนวนคลาส" : "Class count not yet known")
                      : `${importPreview.profile.classes.length} ${language === "th" ? "คลาส" : "classes"}`}</StatusBadge>
                    <StatusBadge>{importPreview.profile.ready_models?.length ?? 0} ready models</StatusBadge>
                  </div>
                  {importPreview.profile.normalized_formats.includes("semantic_masks") && <p className="text-xs text-muted-foreground">{language === "th" ? "จำนวนคลาสไม่นับพื้นหลัง สำหรับการฝึก Mask classes ต้องรวมพื้นหลังด้วย" : "Class count excludes background. Include background when setting Mask classes for training."}</p>}
                  <div className="space-y-2">
                    <p className="text-xs font-medium uppercase text-muted-foreground">{th?"โมเดลที่รองรับ":"Compatible models"}</p>
                    <div className="flex flex-wrap gap-2">
                      {(importPreview.profile.ready_models ?? []).map((model) => (
                        <Badge key={`${model.task}-${model.id}`}>{model.label}</Badge>
                      ))}
                    </div>
                  </div>
                  {(importPreview.profile.conversion_warnings ?? []).length > 0 && (
                    <div className="space-y-2">
                      {(importPreview.profile.conversion_warnings ?? []).slice(0, 3).map((warning) => (
                        <StatusBadge key={warning} tone="warning">
                          {warning}
                        </StatusBadge>
                      ))}
                    </div>
                  )}
                  <div className="space-y-2">
                    <label htmlFor="dataset-collection" className="text-sm font-medium">
                      {language === "th" ? "บันทึกเป็น" : "Save as"}
                    </label>
                    <select id="dataset-collection" value={collectionChoice} onChange={(event) => setCollectionChoice(event.target.value)}
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" disabled={isUploading}>
                      <option value="new">{language === "th" ? "ชุดข้อมูลใหม่" : "New dataset"}</option>
                      {[...new Map(datasets.filter((dataset) => dataset.collectionId)
                        .map((dataset) => [dataset.collectionId!, dataset.collectionName || dataset.name])).entries()].map(([id, name]) => (
                          <option key={id} value={id}>{language === "th" ? "เวอร์ชันใหม่ของ" : "New version of"} {name} ({id.slice(0, 8)})</option>
                        ))}
                    </select>
                    <p className="text-xs text-muted-foreground">{language === "th" ? "ข้อมูลเวอร์ชันเดิมยังคงอยู่ เลขเวอร์ชันที่จองแล้วอาจข้ามได้เมื่อยกเลิก" : "Existing versions are preserved. Version numbers reserved by cancelled imports may be skipped."}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={importFile} disabled={isUploading || isClearing || !pendingFile || !pendingUploadToken}>
                      <Upload className="h-4 w-4" />
                      {th?"นำเข้าชุดข้อมูล":"Import dataset"}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={isUploading || isClearing}
                      onClick={() => void clearStagedUpload()}
                    >
                      {isClearing ? (language === "th" ? "กำลังล้าง..." : "Clearing...") : (language === "th" ? "ล้าง" : "Clear")}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  {[
                    t("dataset.preview.note.inspect"),
                    t("dataset.preview.note.coco"),
                  ].map((note) => (
                    <div
                      className="flex gap-3 rounded-lg border border-border bg-background/70 p-3"
                      key={note}
                    >
                      <FileArchive className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <p className="text-sm leading-6 text-muted-foreground">{note}</p>
                    </div>
                  ))}
                </>
              )}
            </CardContent>
          </Card>
        </section>
          </DialogContent>
        </Dialog>
        <Dialog open={!!targets.length} onOpenChange={()=>{if(!deleting){deleteRequest.current++;setTargets([]);setDeleteError("")}}}>
          <DialogContent showCloseButton={!deleting}>
            <DialogHeader><DialogTitle>{th ? "ลบชุดข้อมูล" : "Delete datasets"} ({targets.length})</DialogTitle>
              <DialogDescription>{th ? "ลบไฟล์ถาวร จะเทรนหรือประเมินซ้ำจากเวอร์ชันนี้ไม่ได้" : "Permanently remove files. Retraining and evaluation on these versions will no longer be possible."}</DialogDescription>
            </DialogHeader>
            <ul className="max-h-[40dvh] divide-y overflow-auto text-sm">{targets.map((d,i)=><li key={d.id} className="break-all py-2">{d.name} {d.version && "v"+d.version} · {impact ? impact[i]+(th ? " งานที่อ้างอิง" : " linked runs") : "…"}</li>)}</ul>
            {deleteError && <p role="alert" className="text-destructive">{deleteError}</p>}
            <DialogFooter><Button variant="outline" disabled={deleting} onClick={()=>{deleteRequest.current++;setTargets([]);setDeleteError("")}}>{th?"ยกเลิก":"Cancel"}</Button>
            <Button disabled={!impact || deleting} variant="destructive" onClick={removeSelected}>{deleting?"…":th?"ยืนยันการลบ":"Confirm delete"}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
        <section className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input className="h-10 min-w-0 flex-1 basis-36 rounded-md border px-3 text-sm" type="search" aria-label={th?"ค้นหาชุดข้อมูล":"Search datasets"} placeholder={th?"ค้นหาชื่อหรือคลาส":"Search by name or class"} value={search} onChange={e=>{setSearch(e.target.value);setIds([])}}/>
            <select className="h-10 rounded-md border bg-background px-2 text-sm" aria-label={th?"ประเภทงาน":"Task type"} value={kind} onChange={e=>{setKind(e.target.value);setIds([])}}>
              <option value="">{th?"ทุกประเภทงาน":"All tasks"}</option>
              {[...new Set(datasets.flatMap(d=>taskTagOptions(d).map(o=>o.id)))].filter(Boolean).map(k=><option key={k} value={k}>{formatLabel(k)}</option>)}
            </select>
            <Button variant="outline" size="icon" title={grid ? (th?"รายการ":"List") : (th?"ตาราง":"Grid")} onClick={()=>setGrid(!grid)}>{grid?<List/>:<LayoutGrid/>}</Button>
          </div>
          {shown.length>0 && <div className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={selected.length===shown.length} onChange={e=>setIds(e.target.checked?shown.map(d=>d.id):[])}/>{th?"เลือกทั้งหมดที่แสดง":"Select all shown"} ({shown.length})</label>
            {selected.length>0 && <Button variant="destructive" onClick={()=>prepareDelete(selected)}><Trash2/>{th?"ลบที่เลือก":"Delete selected"} ({selected.length})</Button>}
          </div>}
          <div>
            <h2 className="sr-only">{th ? "รายการชุดข้อมูล" : "Dataset Inventory"}</h2>
            <CardDescription>
              {isLoading
                ? t("dataset.inventory.loading")
                : th ? `พร้อมใช้งาน ${datasets.length} ชุด` : `${datasets.length} ${t("dataset.inventory.available")}`}
            </CardDescription>
          </div>
          <div>
            {isLoading ? (
              <LoadingState compact icon={Database} title={language === "th" ? "กำลังโหลดชุดข้อมูล" : "Loading datasets"} />
            ) : loadError ? (
              <EmptyState
                icon={AlertCircle}
                title="Dataset service unavailable"
                description={loadError}
                actions={
                  <Button variant="outline" onClick={fetchDatasets}>
                    Retry
                  </Button>
                }
              />
            ) : shown.length === 0 ? (
              <EmptyState
                icon={ImageIcon}
                title={datasets.length ? (th?"ไม่พบข้อมูล":"No matches") : (th?"ยังไม่มีชุดข้อมูล":"No datasets yet")}
                actions={datasets.length ? <Button onClick={()=>{setSearch("");setKind("")}}>{th?"ล้างตัวกรอง":"Clear filters"}</Button>:<Button onClick={()=>setUploadOpen(true)}>{th?"เลือก ZIP":"Select ZIP"}</Button>}
                description={t("dataset.empty.description")}
              />
            ) : (
              <div className={grid ? "grid gap-4 xl:grid-cols-2":"space-y-3"}>
                {!targets.length && deleteError && (
                  <StatusBadge tone="danger" className="w-fit">
                    {deleteError}
                  </StatusBadge>
                )}
                {shown.map((dataset) => (
                  <article
                    key={dataset.id}
                    className={"flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 "+(grid?"":"xl:flex-row xl:items-center xl:justify-between")}
                  >
                    <div className="flex min-w-0 gap-4">
                      <div className="flex shrink-0 flex-col items-center gap-3">
                        <input type="checkbox" className="size-4" aria-label={dataset.name} checked={ids.includes(dataset.id)} onChange={e=>setIds(e.target.checked?[...ids,dataset.id]:ids.filter(id=>id!==dataset.id))}/>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img className="size-12 rounded-md object-cover" loading="lazy" alt="" src={API_URL+"/api/dataset-versions/"+encodeURIComponent(dataset.id)+"/images/0/thumbnail"} onError={e=>e.currentTarget.hidden=true}/>
                      </div>
                      <div className="min-w-0">
                        <h2 className="break-words font-medium">{dataset.collectionName || dataset.name}{dataset.version ? ` · v${dataset.version}` : ""}</h2>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                          <span>{dataset.images.toLocaleString()} {th?"ภาพ":"images"}</span>
                          <span>{dataset.size}</span>
                          <span>{new Date(dataset.createdAt).toLocaleString(language === "th" ? "th-TH" : "en-US")}</span>
                        </div>
                        <div className="mt-3 flex items-center gap-2">
                          <p className="text-xs font-medium uppercase text-muted-foreground">{th?"ป้ายกำกับ":"Display tags"}</p>
                          <Button className="h-7 px-2 text-xs" variant="ghost" size="sm" onClick={() => setTagDialog(dataset)}>
                            <Settings2 className="h-3.5 w-3.5" />{th?"ปรับแต่ง":"Customize"}
                          </Button>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-4">
                          <div>
                            <p className="text-xs font-medium uppercase text-muted-foreground">{th?"ประเภทงาน":"Task"}</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              {(tagPreferences[dataset.id]?.tasks ?? defaultDatasetTags(dataset).tasks).map((task) => (
                                <StatusBadge key={task} tone="success">{formatLabel(task)}</StatusBadge>
                              ))}
                              {(tagPreferences[dataset.id]?.tasks ?? defaultDatasetTags(dataset).tasks).length === 0 && <span className="text-xs text-muted-foreground">{th?"ไม่มีป้ายประเภทงาน":"No task tags"}</span>}
                            </div>
                          </div>
                          <div>
                            <p className="text-xs font-medium uppercase text-muted-foreground">{th?"โมเดล":"Models"}</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              {displayModelTags(dataset, tagPreferences[dataset.id]).map((model) => (
                                <Badge key={`${dataset.id}-${model.id}`}>{model.label}</Badge>
                              ))}
                              {displayModelTags(dataset, tagPreferences[dataset.id]).length === 0 && <span className="text-xs text-muted-foreground">{th?"ไม่มีป้ายโมเดล":"No model tags"}</span>}
                            </div>
                          </div>
                          {dataset.classesKnown === false && <p className="text-xs text-muted-foreground">{language === "th" ? "ยังไม่ทราบจำนวนคลาส" : "Class count not yet known"}</p>}
                          {dataset.classes?.length > 0 && (
                            <div>
                              <p className="text-xs font-medium text-muted-foreground">{th?"คลาส":"Classes"} ({datasetClassNames(dataset).length})</p>
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {datasetClassNames(dataset).slice(0, 10).map((className) => <Badge key={className}>{className}</Badge>)}
                                {datasetClassNames(dataset).length > 10 && (
                                  <Button className="h-auto px-1 py-0.5 text-xs" onClick={() => setClassDialog({ name: dataset.name, classes: datasetClassNames(dataset) })} size="sm" type="button" variant="ghost">
                                    +{datasetClassNames(dataset).length - 10} more
                                  </Button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                        {(dataset.conversionWarnings?.length ?? 0) > 0 && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {dataset.conversionWarnings?.slice(0, 2).map((warning) => (
                              <StatusBadge key={warning} tone="warning">
                                {warning}
                              </StatusBadge>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="mt-auto flex flex-wrap items-center gap-2">
                      <Button asChild size="sm"><Link href={"/tasks/new?dataset="+encodeURIComponent(dataset.id)}>{th?"เทรนด้วยชุดนี้":"Train with dataset"}</Link></Button>
                      <Button asChild variant="outline" size="sm"><Link href={`/dataset/${encodeURIComponent(dataset.id)}`}><FolderOpen className="h-4 w-4" />{language === "th" ? "รายละเอียด" : "Details"}</Link></Button>
                      <Button variant="ghost" size="icon" aria-label={(th?"ลบ ":"Delete ")+dataset.name} onClick={()=>prepareDelete([dataset])}><Trash2 className="text-destructive"/></Button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>
        <Dialog open={tagDialog !== null} onOpenChange={(open) => !open && setTagDialog(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{th?"ปรับป้ายกำกับ":"Customize display tags"}</DialogTitle>
              <DialogDescription>
                {th?"ป้ายกำกับเปลี่ยนเฉพาะการแสดงผลในเบราว์เซอร์นี้ ไม่มีผลต่อการเทรน":"These tags only change how this dataset appears in this browser. Training compatibility is unchanged."}
              </DialogDescription>
            </DialogHeader>
            {tagDialog && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <p className="text-sm font-medium">{th?"ประเภทงาน":"Task tags"}</p>
                  <div className="flex flex-wrap gap-2">
                    {taskTagOptions(tagDialog).map((option) => {
                      const selected = (tagPreferences[tagDialog.id] ?? defaultDatasetTags(tagDialog)).tasks.includes(option.id);
                      return <Button aria-pressed={selected} key={option.id} size="sm" variant={selected ? "default" : "outline"} onClick={() => toggleDisplayTag("tasks", option.id)}>{option.label}</Button>;
                    })}
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-sm font-medium">{th?"โมเดล":"Model tags"}</p>
                  <div className="flex flex-wrap gap-2">
                    {modelTagOptions(tagDialog).map((option) => {
                      const selected = (tagPreferences[tagDialog.id] ?? defaultDatasetTags(tagDialog)).models.includes(option.id);
                      return <Button aria-pressed={selected} key={option.id} size="sm" variant={selected ? "default" : "outline"} onClick={() => toggleDisplayTag("models", option.id)}>{option.label}</Button>;
                    })}
                  </div>
                </div>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={resetDisplayTags}><RotateCcw className="h-4 w-4" />{th?"คืนค่า":"Reset"}</Button>
              <Button onClick={() => setTagDialog(null)}>{th?"เสร็จสิ้น":"Done"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={classDialog !== null} onOpenChange={(open) => !open && setClassDialog(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{classDialog?.name} Classes</DialogTitle>
              <DialogDescription>
                {t("dataset.classes.dialogDescription").replace(
                  "{count}",
                  String(classDialog?.classes.length ?? 0),
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="flex max-h-[60vh] flex-wrap gap-2 overflow-y-auto pr-1">
              {classDialog?.classes.map((className) => (
                <Badge key={className}>{className}</Badge>
              ))}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}
