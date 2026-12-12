"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ChartLine, CircleGauge, Download, Sparkles, Square, Target, Terminal, Trophy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { MetricsCharts, formatMetricValue, type MetricRow } from "@/components/workspace/metrics-charts";
import { ModelTestDialog } from "@/components/tasks/model-test-dialog";
import { EvaluationPanel } from "@/components/tasks/evaluation-panel";
import { StatusBadge, type StatusTone } from "@/components/workspace/status-badge";
import { apiBaseUrl, artifactDownloadUrl } from "@/lib/api";
import type { TrainingTask } from "@/lib/trainingConfig";
import { useLanguage } from "@/components/language-provider";
import { ComputeJob, computeActive, computeMessage, executionReadiness } from '@/lib/compute';
import { useComputeAvailability } from '@/lib/use-compute-availability';
import { useRouter, useSearchParams } from 'next/navigation';

const API_URL = apiBaseUrl();
const TERMINAL = new Set(["completed", "exited", "failed", "stopped", "cancelled", "not_found"]);

function tone(status: string): StatusTone {
  if (["completed", "exited", "running", "started"].includes(status)) return "success";
  if (["queued", "stopping", "stopped", "cancelled"].includes(status)) return "warning";
  if (status === "failed") return "danger";
  return "neutral";
}

function number(row: MetricRow | undefined, key: string) {
  const value = row?.[key]; const parsed = Number(value);
  return value !== "" && value != null && Number.isFinite(parsed) ? parsed : undefined;
}

function maxEpoch(rows: MetricRow[]) {
  let highest = -Infinity;
  for (const row of rows) {
    const value = number(row, "epoch");
    if (value !== undefined && value > highest) highest = value;
  }
  return highest;
}

export function mergeMetrics(current: MetricRow[], incoming: MetricRow[] | null | undefined): MetricRow[] {
  if (!incoming || incoming.length === 0) return current;
  if (current.length === 0) return incoming;
  const currentEpoch = maxEpoch(current);
  const incomingEpoch = maxEpoch(incoming);
  if (incomingEpoch > currentEpoch) return incoming;
  if (incomingEpoch < currentEpoch) return current;
  return incoming.length >= current.length ? incoming : current;
}

function bytes(size: number) {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${size} B`;
}

export function TaskRun({ task, onRefresh }: { task: TrainingTask; onRefresh: () => Promise<void> }) {
  const { t, language } = useLanguage();
  const router = useRouter();
  const search = useSearchParams();
  const evaluationJob = search.get('evaluationJob');
  const predictionJob = search.get('predictionJob');
  const predictionKind = search.get('predictionKind') === 'batch_predict' ? 'batch' : 'single';
  const [computeJob, setComputeJob] = useState<ComputeJob | null>(task.computeJob ?? null);
  const computeAvailability = useComputeAvailability(computeJob?.status === 'queued');
  const queuedReadiness = computeJob?.status === 'queued' ? executionReadiness(computeJob.requestedExecution, computeAvailability) : null;
  const computeJobId = task.computeJob?.id;
  const computeJobActive = task.computeJob ? computeActive(task.computeJob) : false;
  useEffect(() => {
    if (!computeJobId || !computeJobActive) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`${API_URL}/api/compute/jobs/${computeJobId}`, { signal: controller.signal });
        if (response.ok) {
          const current = await response.json().catch(() => null);
          if (controller.signal.aborted) return;
          if (current && typeof current === "object" && "status" in current) {
            setComputeJob(current);
            if (!computeActive(current)) return;
          }
        }
      } catch { /* Event stream continues to expose persisted train status. */ }
      if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [computeJobId, computeJobActive]);
  const [streamStatus, setStatus] = useState(task.status);
  const status = TERMINAL.has(task.status) ? task.status : streamStatus;
  const [logs, setLogs] = useState("");
  const [metrics, setMetrics] = useState<MetricRow[]>([]);
  const [showLogs, setShowLogs] = useState(!TERMINAL.has(task.status));
  const [stopping, setStopping] = useState(false);
  const [streamError, setStreamError] = useState("");
  const [testOpen, setTestOpen] = useState(Boolean(predictionJob));
  const [testEval, setTestEval] = useState<{ test_accuracy?: number; test_loss?: number; test_images?: number; checkpoint?: string; test_map50?: number; test_map50_95?: number; test_precision?: number; test_recall?: number; test_pixel_accuracy?: number; test_mean_iou?: number } | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (predictionJob) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Open the job selected by a notification.
      setTestOpen(true);
    }
  }, [predictionJob]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_URL}/api/tasks/${encodeURIComponent(task.id)}/logs`, { signal: controller.signal, cache: "no-store" })
      .then((response) => (response.ok ? response.json().catch(() => null) : null))
      .then((data) => {
        if (!controller.signal.aborted && typeof data?.logs === "string" && data.logs.length > 0) {
          setLogs((current) => (data.logs.length >= current.length ? data.logs : current));
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [task.id]);

  const fetchRunMetrics = useCallback(async (signal?: AbortSignal): Promise<MetricRow[] | null> => {
    if (!task.runSlug) return null;
    try {
      const response = await fetch(`${API_URL}/api/metrics/${encodeURIComponent(task.runSlug)}`, {
        signal,
        cache: "no-store",
      });
      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      return !signal?.aborted && Array.isArray(data?.metrics) ? data.metrics : null;
    } catch {
      return null;
    }
  }, [task.runSlug]);

  useEffect(() => {
    if (!task.runSlug) return;
    const controller = new AbortController();
    void fetchRunMetrics(controller.signal).then((incoming) => {
      if (!controller.signal.aborted && incoming) {
        setMetrics((current) => mergeMetrics(current, incoming));
      }
    });
    return () => controller.abort();
  }, [task.runSlug, fetchRunMetrics]);

  // Optional held-out test result, written by the trainer only when the
  // dataset shipped a test/ split. Fetched via the existing artifact endpoint,
  // so a run without it simply 404s and no box is shown.
  useEffect(() => {
    if (!task.runSlug) return;
    const controller = new AbortController();
    fetch(`${API_URL}/api/runs/${encodeURIComponent(task.runSlug)}/files/test_evaluation.json`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json().catch(() => null) : null))
      .then((data) => {
        if (!controller.signal.aborted) setTestEval(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setTestEval(null);
      });
    return () => controller.abort();
  }, [task.runSlug]);

  useEffect(() => {
    if (!task.jobId || TERMINAL.has(task.status)) return;
    const controller = new AbortController();
    const source = new EventSource(`${API_URL}/api/jobs/${encodeURIComponent(task.jobId)}/events`);
    const parse = <T,>(event: Event): T | null => {
      try {
        return JSON.parse((event as MessageEvent<string>).data) as T;
      } catch {
        return null;
      }
    };
    source.addEventListener("open", () => setStreamError(""));
    source.addEventListener("snapshot", (event) => {
      const data = parse<{ status?: string; logs?: string; metrics?: MetricRow[] }>(event);
      if (!data) return;
      if (data.status) setStatus(data.status);
      if (typeof data.logs === "string" && data.logs.length > 0) {
        setLogs((current) => (data.logs!.length >= current.length ? data.logs! : current));
      }
      if (Array.isArray(data.metrics) && data.metrics.length > 0) {
        setMetrics((current) => mergeMetrics(current, data.metrics));
      } else if (task.runSlug) {
        void fetchRunMetrics(controller.signal).then((incoming) => {
          if (!controller.signal.aborted && incoming) {
            setMetrics((current) => mergeMetrics(current, incoming));
          }
        });
      }
    });
    source.addEventListener("log", (event) => {
      const data = parse<{ text?: string; replace?: boolean }>(event);
      if (!data || typeof data.text !== "string") return;
      setLogs((current) => (data.replace ? data.text! : current + data.text!));
    });
    source.addEventListener("metrics", (event) => {
      const data = parse<{ metrics?: MetricRow[] }>(event);
      if (data?.metrics) setMetrics((current) => mergeMetrics(current, data.metrics));
    });
    source.addEventListener("status", (event) => {
      const data = parse<{ status?: string }>(event);
      if (data?.status) setStatus(data.status);
    });
    const onEnd = (event: Event) => {
      const data = parse<{ status?: string; metrics?: MetricRow[] }>(event);
      if (data?.status) setStatus(data.status);
      if (data?.metrics) setMetrics((current) => mergeMetrics(current, data.metrics));
      source.close();
      void fetchRunMetrics(controller.signal).then((incoming) => {
        if (!controller.signal.aborted && incoming) {
          setMetrics((current) => mergeMetrics(current, incoming));
        }
      });
      void onRefresh();
    };
    source.addEventListener("end", onEnd);
    source.addEventListener("done", onEnd);
    source.onerror = () => setStreamError("Live updates reconnecting...");
    return () => {
      controller.abort();
      source.close();
    };
  }, [task.jobId, task.status, task.runSlug, onRefresh, fetchRunMetrics]);

  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; }, [logs]);
  const latest = metrics[metrics.length - 1];
  const epoch = number(latest, "epoch") ?? 0;
  const progress = task.epochs ? Math.min(epoch / task.epochs * 100, 100) : 0;
  const keys = useMemo(() => latest ? Object.keys(latest).filter((key) => key !== "epoch" && number(latest, key) !== undefined) : [], [latest]);
  const active = !TERMINAL.has(status);
  const files = (task.files ?? []).filter((file) => ["pt", "pth", "csv", "log", "json"].some((extension) => file.name.endsWith(`.${extension}`)));
  // Model testing supports classification (top-k labels), object detection
  // (bounding boxes), and segmentation (mask overlay).
  const canTestModel =
    status === "completed" &&
    ["image_classification", "object_detection", "segmentation"].includes(task.taskType) &&
    Boolean(task.runSlug);

  const stop = async () => {
    setStopping(true);
    const response = await fetch(`${API_URL}/api/tasks/${task.id}/stop`, { method: "POST" });
    const data = await response.json().catch(() => ({}));
    if (response.ok) setStatus(data.status || "stopping"); else setStreamError(data.detail || "Stop failed");
    setStopping(false);
  };

  // Plots ultralytics writes into a finished YOLO run. Shown only for the files
  // that actually exist (older runs, or non-YOLO trainers, simply have none),
  // resolved from the run's own file listing so no extra request is needed.
  const yoloPlots = useMemo(() => {
    if (!TERMINAL.has(status) || !task.runSlug) return [];
    const wanted: { file: string; labelKey: string }[] = [
      { file: "results.png", labelKey: "plots.results" },
      { file: "confusion_matrix.png", labelKey: "plots.confusion" },
      { file: "confusion_matrix_normalized.png", labelKey: "plots.confusionNormalized" },
      { file: "BoxPR_curve.png", labelKey: "plots.pr" },
      { file: "BoxF1_curve.png", labelKey: "plots.f1" },
      { file: "BoxP_curve.png", labelKey: "plots.precision" },
      { file: "BoxR_curve.png", labelKey: "plots.recall" },
    ];
    const available = new Map((task.files ?? []).map((file) => [file.name, file.path]));
    return wanted
      .filter((item) => available.has(item.file))
      .map((item) => ({ ...item, path: available.get(item.file)! }));
  }, [task.files, task.runSlug, status]);

  // Held-out test-set result, shaped per task: classification=accuracy,
  // detection(YOLO)=mAP, semantic=pixel accuracy + mIoU, instance/Faster
  // R-CNN=test loss. The first matching metric decides how the box reads.
  const testEvalCard = (() => {
    const te = testEval;
    if (!te) return null;
    const pct = (value: number) => `${(value * 100).toFixed(2)}%`;
    let title = t("test.eval.title");
    let cells: { label: string; value: string; highlight?: boolean }[] = [];
    if (typeof te.test_map50 === "number") {
      title = t("test.eval.titleDetection");
      cells = [
        { label: t("test.eval.map50"), value: pct(te.test_map50), highlight: true },
        { label: t("test.eval.map"), value: typeof te.test_map50_95 === "number" ? pct(te.test_map50_95) : "-" },
        { label: t("test.eval.images"), value: String(te.test_images ?? "-") },
      ];
    } else if (typeof te.test_pixel_accuracy === "number") {
      title = t("test.eval.titleDetection");
      cells = [
        { label: t("test.eval.pixelAccuracy"), value: pct(te.test_pixel_accuracy), highlight: true },
        { label: t("test.eval.miou"), value: typeof te.test_mean_iou === "number" ? pct(te.test_mean_iou) : "-" },
        { label: t("test.eval.images"), value: String(te.test_images ?? "-") },
      ];
    } else if (typeof te.test_accuracy === "number") {
      cells = [
        { label: t("test.eval.accuracy"), value: pct(te.test_accuracy), highlight: true },
        { label: t("test.eval.loss"), value: typeof te.test_loss === "number" ? te.test_loss.toFixed(4) : "-" },
        { label: t("test.eval.images"), value: String(te.test_images ?? "-") },
      ];
    } else if (typeof te.test_loss === "number") {
      title = t("test.eval.titleDetection");
      cells = [
        { label: t("test.eval.loss"), value: te.test_loss.toFixed(4), highlight: true },
        { label: t("test.eval.images"), value: String(te.test_images ?? "-") },
      ];
    }
    if (cells.length === 0) return null;
    return (
      <Card className="border-emerald-500/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Target className="h-5 w-5" />{title}</CardTitle>
          <CardDescription>{t("test.eval.description")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          {cells.map((cell) => (
            <div key={cell.label} className={`rounded-md border p-4 ${cell.highlight ? "bg-emerald-500/10" : ""}`}>
              <p className="text-xs text-muted-foreground">{cell.label}</p>
              <p className={`mt-1 font-semibold tabular-nums ${cell.highlight ? "text-3xl" : "text-2xl"}`}>{cell.value}</p>
            </div>
          ))}
        </CardContent>
      </Card>
    );
  })();

  return <div className="space-y-4">
    <div className="console-surface flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-md border"><Activity className={`h-5 w-5 ${active ? "animate-pulse" : ""}`} /></div>
      <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="font-medium">{task.modelName}</p><StatusBadge tone={tone(status)}>{status}</StatusBadge>{streamError && <StatusBadge tone="warning">{streamError}</StatusBadge>}</div><p className="mt-1 break-words text-sm text-muted-foreground">{task.displayName}{task.datasetName ? ` - ${task.datasetCollectionName || task.datasetName}${task.datasetVersion ? ` v${task.datasetVersion}` : ""}` : ""}</p>
        {task.datasetProvenance === 'unverified' && <p className="mt-1 text-xs text-muted-foreground">{!task.datasetContentSha256
          ? (language === 'th' ? 'ไม่มีข้อมูลยืนยันเนื้อหา dataset สำหรับงานนี้' : 'Dataset verification metadata is unavailable for this run.')
          : active
            ? (language === 'th' ? 'กำลังรอยืนยันข้อมูลต้นทางเมื่อการฝึกเสร็จ' : 'Source verification is pending completion of training.')
            : ['cancelled', 'stopped', 'failed'].includes(status)
              ? (language === 'th' ? 'งานหยุดก่อนการยืนยันข้อมูลต้นทางเสร็จสมบูรณ์' : 'Source verification did not complete because the run stopped.')
              : (language === 'th' ? 'ยังยืนยันข้อมูลต้นทางของงานนี้ไม่ได้' : 'The source dataset for this run could not be verified.')}</p>}
        {task.datasetStatus === 'deleted' && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{language === 'th' ? 'ชุดข้อมูลเวอร์ชันนี้ถูกลบแล้ว จึงไม่สามารถใช้ข้อมูลเดิมเทรนหรือประเมินซ้ำได้' : 'This dataset version was removed and cannot be used for retraining or reevaluation.'}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-4"><div><p className="text-2xl font-semibold">{Math.round(epoch)}/{task.epochs}</p><p className="text-sm text-muted-foreground">epochs</p></div>{canTestModel && <Button onClick={() => setTestOpen(true)}><Sparkles className="h-4 w-4" />Test Model</Button>}{active && <Button variant="destructive" onClick={stop} disabled={stopping}><Square className="h-4 w-4" />{stopping ? "Stopping..." : "Stop Run"}</Button>}</div>
    </div>
    {computeJob && <div className="space-y-2 border-b pb-4 text-sm">
      <p>{language === 'th' ? 'อุปกรณ์ที่เลือก' : 'Requested device'}: {computeJob.requestedExecution?.mode === 'gpu' ? computeJob.requestedExecution.gpuUuid : computeJob.requestedExecution?.mode === 'cpu' ? 'CPU' : 'Auto GPU'}</p>
      <p>{language === 'th' ? 'อุปกรณ์ที่ใช้จริง' : 'Assigned device'}: {computeJob.assignedGpu?.name || computeJob.assignedGpu?.uuid || (computeJob.requestedExecution?.mode === 'cpu' && computeJob.status !== 'queued' ? 'CPU' : '—')}</p>
      {queuedReadiness === 'offline' && <p role="status" className="text-amber-600 dark:text-amber-400">{t('tasks.queue.offline')}</p>}
      {queuedReadiness === 'unavailable' && <p role="status" className="text-amber-600 dark:text-amber-400">{t('tasks.queue.unavailable')}</p>}
      {computeJob.queueReason && !(queuedReadiness === 'offline' && computeJob.queueReason === 'worker_offline') && <p role="status" className="text-muted-foreground">{computeMessage(computeJob.queueReason, language === 'th')}</p>}
      {computeJob.errorCode && <p role="alert" className="text-destructive">{computeMessage(computeJob.errorCode, language === 'th', computeJob.error)}</p>}
      {['failed','stopped','cancelled','completed'].includes(status) && <Button variant="outline" onClick={async () => {
        const response = await fetch(`${API_URL}/api/tasks/${task.id}/clone`, { method: 'POST' });
        const data = await response.json().catch(() => null);
        if (response.ok && data?.id) router.push(`/tasks/${data.id}`); else setStreamError(typeof data?.detail === 'string' ? data.detail : 'Could not create a new draft');
      }}><Activity className="h-4 w-4" />Train again</Button>}
    </div>}
    <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
      <Card><CardHeader><div className="flex justify-between"><div><CardTitle>Progress</CardTitle><CardDescription>{progress.toFixed(1)}% complete</CardDescription></div><Badge variant="outline">Epoch {Math.round(epoch)}</Badge></div></CardHeader><CardContent><Progress value={progress} className="h-3" /></CardContent></Card>
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><CircleGauge className="h-5 w-5" />Latest Metrics</CardTitle></CardHeader><CardContent className="grid grid-cols-2 gap-3 md:grid-cols-4">{(keys.length ? keys.slice(0, 8) : ["train/loss", "val/loss", "val/accuracy", "lr"]).map((key) => <div key={key} className="rounded-md border p-3"><p className="break-words text-xs text-muted-foreground">{key}</p><p className="mt-2 text-xl font-semibold">{formatMetricValue(key, latest?.[key])}</p></div>)}</CardContent></Card>
    </div>
    {testEvalCard}
    {status === "completed" && task.runSlug && <EvaluationPanel key={`evaluation:${task.runSlug}:${evaluationJob ?? ''}`} runSlug={task.runSlug} modelType={task.modelType} taskType={task.taskType} initialJobId={evaluationJob} />}
    {metrics.length > 0 && <MetricsCharts metrics={metrics} />}
    {yoloPlots.length > 0 && (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ChartLine className="h-5 w-5" />{t("plots.title")}</CardTitle>
          <CardDescription>{t("plots.description")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          {yoloPlots.map((plot) => (
            <a
              key={plot.file}
              href={artifactDownloadUrl(API_URL, task.runSlug!, plot.path)}
              target="_blank"
              rel="noreferrer"
              className="rounded-md border p-2 transition-colors hover:bg-accent"
            >
              <p className="mb-2 px-1 text-sm font-medium">{t(plot.labelKey)}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={artifactDownloadUrl(API_URL, task.runSlug!, plot.path)}
                alt={t(plot.labelKey)}
                loading="lazy"
                className="w-full rounded bg-white"
              />
            </a>
          ))}
        </CardContent>
      </Card>
    )}
    {TERMINAL.has(status) && files.length > 0 && <Card><CardHeader><CardTitle className="flex items-center gap-2"><Trophy className="h-5 w-5" />Artifacts</CardTitle><CardDescription>{t("tasks.artifacts.description")}</CardDescription></CardHeader><CardContent className="grid gap-2 md:grid-cols-2">{files.map((file) => <a key={file.path} href={artifactDownloadUrl(API_URL, task.runSlug!, file.path)} className="flex items-center justify-between rounded-md border p-3 hover:bg-accent"><span className="min-w-0 break-all text-sm font-medium">{file.name}</span><span className="ml-3 flex shrink-0 items-center gap-2 text-xs text-muted-foreground">{bytes(file.size)}<Download className="h-4 w-4" /></span></a>)}</CardContent></Card>}
    <Button variant="outline" onClick={() => setShowLogs((value) => !value)}><Terminal className="h-4 w-4" />{showLogs ? "Hide Logs" : "Show Logs"}</Button>
    {showLogs && <Card><CardHeader><CardTitle className="flex items-center gap-2"><Terminal className="h-5 w-5" />Logs</CardTitle></CardHeader><CardContent><div ref={logRef} className="h-[460px] overflow-y-auto rounded-md border bg-zinc-950 p-5 font-mono text-sm leading-relaxed text-zinc-100"><pre className="whitespace-pre-wrap">{logs || (active ? t("tasks.logs.preparing") : "No logs available.")}</pre></div></CardContent></Card>}
    {canTestModel && task.runSlug && (
      <ModelTestDialog
        key={`prediction:${task.runSlug}:${predictionJob ?? ''}:${predictionKind}`}
        open={testOpen}
        onOpenChange={setTestOpen}
        runSlug={task.runSlug}
        modelName={task.modelName}
        initialJobId={predictionJob}
        initialMode={predictionKind}
      />
    )}
  </div>;
}
