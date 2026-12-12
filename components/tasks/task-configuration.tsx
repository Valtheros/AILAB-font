"use client";

import Link from 'next/link';
import { useEffectEvent, useEffect, useId, useMemo, useState } from "react";
import { Activity, Boxes, CheckCircle, Cpu, Database, Loader2, Play, RefreshCw, Save, Settings, ShieldCheck, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/workspace/status-badge";
import { useLanguage } from "@/components/language-provider";
import { LoadingState } from "@/components/workspace/loading-state";
import { apiBaseUrl } from "@/lib/api";
import { CVCatalog, ModelSpec, ParamSpec, catalogPlaceholder, modelDefaults, getModel, getTask } from "@/lib/cvCatalog";
import { ConfigValue, TrainingConfig } from "@/lib/trainingConfig";
import { ExecutionSelector } from './execution-selector';
import { executionReadiness, initialComputeAvailability } from '@/lib/compute';
import { commonParameterValue, parameterErrors } from '@/lib/parameter-validation';
import { memoryMessage } from '@/lib/resource-messages';

const API_URL = apiBaseUrl();
const VRAM_ESTIMATE_WARNING = "VRAM is an estimate, not a guarantee against out-of-memory errors.";

interface ResourcePlanPreview {
  ok: boolean;
  estimatedVramMb: number;
  safeLimitMb: number;
  isWithinLimit: boolean;
  batchSize: number;
  device?: string;
  warnings: string[];
  errors: string[];
  suggestions: string[];
}

interface Dataset {
  id: string; name: string; images: number; size: string; formats: string[]; tasks: string[];
  collectionId?: string | null; collectionName?: string | null; version?: number | null;
  datasetTask?: string; canonicalTask?: string; canonicalFormat?: string;
  compatibleModels?: Array<{ id: string; ready: boolean }>;
  labelSchema?: { origin: string; numClasses?: number } | null;
  maskClassIds?: number[] | null;
}

const taskIcons: Record<string, typeof Activity> = { image_classification: Cpu, segmentation: Boxes, object_detection: Activity };

function compatible(dataset: Dataset, model: ModelSpec, taskId: string) {
  const match = dataset.compatibleModels?.find((item) => item.id === model.id);
  return match ? match.ready : model.dataset_formats.some((format) => dataset.formats?.includes(format)) && dataset.tasks?.includes(taskId);
}

function coerce(spec: ParamSpec, raw: string | boolean): ConfigValue {
  if (spec.type === "boolean") return Boolean(raw);
  if (spec.type === "number") {
    if (raw === "") return Number.NaN;
    const value = Number(raw);
    return Number.isFinite(value) ? value : Number(spec.default);
  }
  return String(raw);
}

function ParamInput({ spec, value, onChange, modelType, error, disabled = false }: { spec: ParamSpec; value: ConfigValue; onChange: (value: ConfigValue) => void; modelType: string; error?: string; disabled?: boolean }) {
  const { t } = useLanguage();
  const id = useId();
  const labelKey = spec.key === 'epochs' ? 'config.label.epochs' : spec.key === 'batch_size' ? 'config.label.batch'
    : spec.key === 'image_size' && ['faster_rcnn', 'mask_rcnn'].includes(modelType) ? 'config.label.shortSide'
    : ['image_size', 'imgsz'].includes(spec.key) ? 'config.label.imageSize' : spec.key === 'encoder_name' ? 'config.label.encoder' : '';
  const label = labelKey ? t(labelKey) : t(spec.label);
  const help = spec.key === 'epochs' ? 'config.param.epochs' : spec.key === 'batch_size' ? 'config.param.batch'
    : spec.key === 'image_size' && ['faster_rcnn', 'mask_rcnn'].includes(modelType) ? 'config.param.shortSide'
    : ['image_size', 'imgsz'].includes(spec.key) ? 'config.param.imageSize'
    : ['architecture', 'model_size'].includes(spec.key) ? 'config.param.architecture'
    : spec.key === 'encoder_name' ? 'config.param.encoder' : spec.key === 'pretrained' ? 'config.param.pretrained' : `config.param.${spec.key}`;
  const translatedHelp = t(help);
  const description = translatedHelp === help ? (spec.description ? t(spec.description) : '') : translatedHelp;
  if (spec.type === "boolean") return (
    <div className="flex min-h-24 items-center justify-between rounded-md border p-4">
      <div className="pr-4"><Label htmlFor={id}>{label}</Label>{description && <p id={`${id}-help`} className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>}</div>
      <Switch id={id} aria-describedby={description ? `${id}-help` : undefined} disabled={disabled} checked={Boolean(value)} onCheckedChange={onChange} />
    </div>
  );
  if (spec.type === "select") return (
    <div className="space-y-2"><Label htmlFor={id}>{label}</Label>
      <Select value={String(value ?? spec.default)} onValueChange={onChange} disabled={disabled}><SelectTrigger id={id} aria-invalid={Boolean(error)} aria-describedby={[description ? `${id}-help` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined}><SelectValue /></SelectTrigger>
        <SelectContent>{spec.options?.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
      </Select>{description && <p id={`${id}-help`} className="text-xs leading-5 text-muted-foreground">{description}</p>}
      {error && <p id={`${id}-error`} className="text-xs text-destructive">{error}</p>}
    </div>
  );
  return (
    <div className="space-y-2"><Label htmlFor={id}>{label}</Label>
      <Input id={id} aria-invalid={Boolean(error)} aria-describedby={[description ? `${id}-help` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined} disabled={disabled} type={spec.type === "number" ? "number" : "text"} value={typeof value === 'number' && Number.isNaN(value) ? '' : String(value ?? spec.default)} min={spec.min} max={spec.max} step={spec.step} onChange={(event) => onChange(coerce(spec, event.target.value))} />
      {description && <p id={`${id}-help`} className="text-xs leading-5 text-muted-foreground">{description}</p>}
      {error && <p id={`${id}-error`} className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function TaskConfiguration({ newTask, config, onChange, onSave, onTrain, saveState, starting }: {
  newTask?: boolean;
  config: TrainingConfig;
  onChange: (next: TrainingConfig, persist?: boolean) => void;
  onSave: () => Promise<void>;
  onTrain: () => void;
  saveState: "unsaved" | "saved" | "saving" | "error";
  starting: boolean;
}) {
  const { t, language } = useLanguage();
  const [step,setStep] = useState(0);
  const [catalog, setCatalog] = useState<CVCatalog>(catalogPlaceholder);
  const [catalogStatus, setCatalogStatus] = useState<"loading" | "ready" | "error">("loading");
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [datasetError, setDatasetError] = useState("");
  const [computeAvailability, setComputeAvailability] = useState(initialComputeAvailability);

  const selectedTask = getTask(catalog, config.taskType);
  const selectedModel = getModel(catalog, selectedTask.id, config.modelType);

  useEffect(() => {
    if (catalogStatus !== "ready") return;
    if (config.taskType !== selectedTask.id || config.modelType !== selectedModel.id) {
      const defaults = modelDefaults(selectedModel, catalog.common_params);
      onChange({ ...config, taskType: selectedTask.id, modelType: selectedModel.id, modelName: selectedModel.model_name, datasetName: "", params: defaults.params, batchSize: defaults.batchSize, workers: defaults.workers, amp: defaults.amp }, false);
    }
  }, [catalogStatus, catalog.common_params, config, onChange, selectedModel, selectedTask.id]);

  const update = <K extends keyof TrainingConfig>(key: K, value: TrainingConfig[K]) => onChange({ ...config, [key]: value });
  const updateParam = (key: string, value: ConfigValue) => onChange({ ...config, params: { ...config.params, [key]: value } });
  const datasetsForModel = useMemo(() => datasets.filter((dataset) => compatible(dataset, selectedModel, selectedTask.id)), [datasets, selectedModel, selectedTask.id]);
  const selectedDataset = datasetsForModel.find((dataset) => dataset.name === config.datasetName);
  const labelSchema = selectedDataset?.labelSchema;
  const datasetControlsMasks = selectedModel.id === 'deeplabv3plus' && (labelSchema?.origin === 'label_studio' || labelSchema?.origin === 'coco') && Number.isInteger(labelSchema.numClasses) && Number(labelSchema.numClasses) > 0;
  const maskIds = selectedDataset?.maskClassIds;
  const requiredMaskClasses = maskIds ? Math.max(0, ...maskIds.filter(id => id !== Number(config.params.ignore_index ?? 255))) + 1 : undefined;
  const fieldErrors = parameterErrors(catalog, selectedModel, config, language === 'th', datasetControlsMasks ? Number(labelSchema?.numClasses) : undefined, requiredMaskClasses);
  const parametersInvalid = Object.keys(fieldErrors).length > 0;
  const resourceRequest = JSON.stringify({
    model_type: config.modelType,
    execution: config.execution,
    batch_size: config.batchSize,
    params: { ...config.params, device: config.device, workers: config.workers, amp: config.amp },
  });
  const [resourcePreview, setResourcePreview] = useState<{ request: string; plan: ResourcePlanPreview | null } | null>(null);
  const [resourceCheckAttempt, setResourceCheckAttempt] = useState(0);
  // A response belongs to one configuration; never show a previous model as safe.
  const preview = resourcePreview?.request === resourceRequest ? resourcePreview : null;
  const memory = parametersInvalid ? null : preview?.plan;
  const readiness = executionReadiness(config.execution, computeAvailability);
  const memoryStatus = parametersInvalid ? (language === 'th' ? 'ตรวจค่าพารามิเตอร์' : 'Check parameters') : !preview ? "config.memory.checking" : !memory ? "config.memory.unavailable" : !memory.ok ? "config.memory.adjust" : memory.warnings.length ? "config.memory.readyWithWarnings" : "config.memory.ready";
  const memoryMessages = memory ? [...new Set([...memory.errors, ...memory.warnings.filter((warning) => warning !== VRAM_ESTIMATE_WARNING), ...memory.suggestions])]
    .filter((item, _, all) => item !== 'Reduce batch size or image size until the estimated GPU memory fits the safe limit.' || !all.some(other => other.startsWith('Use batch_size <='))) : [];
  const trainBlockReason = !config.datasetName ? "config.train.selectDataset"
    : parametersInvalid ? (language === 'th' ? 'กรุณาแก้ไขค่าพารามิเตอร์ที่ไม่ถูกต้อง' : 'Correct the invalid parameters before training.')
    : !['ready', 'busy'].includes(readiness) ? `config.device.${readiness}`
    : !memory ? (preview ? "config.memory.retry" : "config.memory.checking")
    : !memory.ok ? "config.train.adjustMemory"
    : saveState === "saving" ? "config.train.saving"
    : saveState === "error" ? "config.train.saveFailed"
    : saveState !== "saved" ? "config.train.saveFirst" : null;
  useEffect(() => {
    if (catalogStatus !== "ready" || parametersInvalid) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`${API_URL}/api/resource-plan/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: resourceRequest,
        signal: controller.signal,
      })
        .then((response) => {
          if (!response.ok) throw new Error("Resource preview unavailable");
          return response.json() as Promise<ResourcePlanPreview>;
        })
        .then((plan) => {
          if (!controller.signal.aborted) setResourcePreview({ request: resourceRequest, plan });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResourcePreview({ request: resourceRequest, plan: null });
        });
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [catalogStatus, resourceRequest, resourceCheckAttempt, parametersInvalid]);

  const chooseTask = (taskId: string) => {
    const task = getTask(catalog, taskId); const model = task.models[0];
    const defaults = modelDefaults(model, catalog.common_params);
    onChange({ ...config, taskType: task.id, modelType: model.id, modelName: model.model_name, datasetName: "", params: defaults.params, batchSize: defaults.batchSize, workers: defaults.workers, amp: defaults.amp });
  };
  const chooseModel = (model: ModelSpec) => {
    const defaults = modelDefaults(model, catalog.common_params);
    onChange({ ...config, modelType: model.id, modelName: model.model_name, datasetName: "", params: { ...defaults.params, device: config.device }, batchSize: defaults.batchSize, workers: defaults.workers, amp: defaults.amp });
  };
  const commonValue = (spec: ParamSpec) => commonParameterValue(config, spec);
  const updateCommon = (spec: ParamSpec, value: ConfigValue) => {
    const next = { ...config, params: { ...config.params, [spec.key]: value } };
    if (spec.key === "epochs") next.epochs = Number(value);
    if (spec.key === "batch_size") next.batchSize = Number(value);
    if (spec.key === "device") { next.device = String(value); next.deviceSelection = "manual"; }
    if (spec.key === "workers") next.workers = Number(value);
    if (spec.key === "amp") next.amp = Boolean(value);
    if (spec.key === "seed") next.seed = Number(value);
    onChange(next);
  };
  const chooseDataset = (dataset: Dataset, configOverride = config, model = selectedModel) => {
    setDatasetError("");
    const config = configOverride;
    const selectedModel = model;
    if (selectedModel.id === 'deeplabv3plus' && dataset.labelSchema?.origin === 'coco' && dataset.labelSchema.numClasses) {
      onChange({ ...config, datasetName: dataset.name, params: { ...config.params, num_classes: dataset.labelSchema.numClasses, ignore_index: 255 } });
      return;
    }
    if (selectedModel.id === 'deeplabv3plus' && dataset.maskClassIds && dataset.labelSchema?.origin !== 'label_studio') {
      const ignored = Number(config.params.ignore_index ?? 255);
      const minimum = Math.max(0, ...dataset.maskClassIds.filter(id => id !== ignored)) + 1;
      const current = Number(config.params.num_classes ?? selectedModel.params.find(spec => spec.key === 'num_classes')?.default ?? 2);
      onChange({ ...config, datasetName: dataset.name, params: { ...config.params, num_classes: Math.max(current, minimum) } });
    } else onChange({ ...config, datasetName: dataset.name });
  };
  const beginnerKeys = new Set(['architecture', 'model_size', 'encoder_name', 'image_size', 'imgsz', 'pretrained']);
  const basicModelParams = selectedModel.params.filter((spec) => beginnerKeys.has(spec.key));
  const advancedModelParams = selectedModel.params.filter((spec) => !beginnerKeys.has(spec.key));
  const advancedCommonParams = catalog.common_params.filter((spec) => !['device', 'epochs', 'batch_size'].includes(spec.key));

  const seedLinkedDataset = useEffectEvent((catalog: CVCatalog, datasets: Dataset[]) => {
    if (!newTask) return;
    const id = new URLSearchParams(window.location.search).get("dataset");
    if (!id) return;
    const dataset = datasets.find(item => item.id === id);
    if (dataset) {
      for (const task of catalog.tasks) {
        const model = task.models.find(m => compatible(dataset, m, task.id));
        if (!model) continue;
        const defaults = modelDefaults(model, catalog.common_params);
        setStep(2);
        chooseDataset(dataset, { ...config, taskType: task.id, modelType: model.id, modelName: model.model_name,
          params: defaults.params, batchSize: defaults.batchSize, workers: defaults.workers, amp: defaults.amp,
          datasetName: dataset.name }, model);
        return;
      }
    }
    setDatasetError(language === "th" ? "ใช้ชุดข้อมูลจากลิงก์ไม่ได้ กรุณาเลือกใหม่" : "Linked dataset unavailable or incompatible. Select another dataset.");
  });

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetch(`${API_URL}/api/model-catalog`,{signal:controller.signal}).then((response) => { if (!response.ok) throw new Error(); return response.json(); }),
      fetch(`${API_URL}/api/datasets`,{signal:controller.signal}).then((response) => { if (!response.ok) throw new Error(); return response.json(); }),
    ]).then(([nextCatalog, nextDatasets]) => {
      if (controller.signal.aborted) return;
      setCatalog(nextCatalog); setDatasets(nextDatasets.datasets ?? []); setCatalogStatus("ready");
      seedLinkedDataset(nextCatalog, nextDatasets.datasets ?? []);
    }).catch(() => { if (!controller.signal.aborted) setCatalogStatus("error"); });
    return () => controller.abort();
  }, []);

  if (catalogStatus === "loading") return <LoadingState icon={Settings} title={language === "th" ? "กำลังโหลดการตั้งค่า" : "Loading configuration"} />;
  if (catalogStatus === "error") return (
    <Card><CardContent className="flex min-h-48 items-center justify-center gap-2 text-muted-foreground">
      <TriangleAlert className="h-5 w-5" />
      {language === "th" ? "โหลดรายการโมเดลไม่สำเร็จ" : "Model catalog unavailable"}
    </CardContent></Card>
  );

  const thai = language === "th";
  const steps = thai ? ["ประเภทงาน","โมเดล","ชุดข้อมูล","ตั้งค่า","ตรวจสอบ"] : ["Task","Model","Dataset","Settings","Review"];
  const current: Record<string, unknown> = { ...config.params, batch_size: config.batchSize, workers: config.workers, amp: config.amp };
  const changes = Object.entries(selectedModel.safe_defaults ?? {}).filter(([key, value]) => current[key] !== value);
  return <div className="mx-auto max-w-5xl space-y-4">
    {newTask && <p className="break-words text-sm text-muted-foreground">{t(selectedTask.label)} · {selectedModel.label} · {selectedDataset?.name || t("tasks.noDataset")}</p>}
    <nav className="sticky top-16 z-20 grid grid-cols-5 border-y bg-background py-2">
      {steps.map((label,i) => <button type="button" key={label} className="flex flex-col items-center justify-center gap-1 rounded-md py-1 text-xs font-medium hover:bg-accent aria-[current=step]:bg-primary/10 aria-[current=step]:text-primary sm:flex-row sm:gap-2 sm:text-sm"
        aria-current={newTask && i===step ? "step":undefined} onClick={() => { if(newTask){setStep(i); window.scrollTo(0,0);return;} const el = document.getElementById("step-"+i); el?.focus({preventScroll:true}); el?.scrollIntoView(); }}>
        <span className="font-semibold text-primary">{i+1}</span>{label}
      </button>)}
    </nav>
    <div className="flex justify-end"><StatusBadge tone={saveState === "error" ? "warning" : "neutral"}>{t(saveState === "unsaved" ? "config.save.unsaved" : saveState === "saving" ? "config.save.saving" : saveState === "error" ? "config.save.failed" : "config.save.saved")}</StatusBadge></div>
    <Card hidden={newTask && step !== 0} id="step-0" tabIndex={-1} className="scroll-mt-36 border-0 shadow-none"><CardHeader><CardTitle className="flex items-center gap-2"><Settings className="h-5 w-5" />{t('config.title.task')}</CardTitle><CardDescription>{t("config.task.description")}</CardDescription></CardHeader>
      <CardContent className="grid gap-2 md:grid-cols-3">{catalog.tasks.map((task) => { const Icon = taskIcons[task.id] ?? Activity; const active = task.id === selectedTask.id; return <button key={task.id} onClick={() => chooseTask(task.id)} className={`rounded-md border p-3 text-left ${active ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent"}`}><Icon className="mb-3 h-5 w-5 max-sm:hidden" /><p className="font-medium">{t(task.label)}</p><p className={`text-xs ${active ? "text-primary" : "text-muted-foreground"}`}>{task.models.length} {t('config.models')}</p></button>; })}</CardContent>
    </Card>
    <Card hidden={newTask && step !== 1} id="step-1" tabIndex={-1} className="scroll-mt-36 border-0 shadow-none"><CardHeader><CardTitle className="flex items-center gap-2"><Cpu className="h-5 w-5" />{t('config.title.model')}</CardTitle><CardDescription>{t(selectedTask.description)}</CardDescription></CardHeader>
      <CardContent className="grid gap-3 md:grid-cols-2">{selectedTask.models.map((model) => { const active = model.id === selectedModel.id; return <button key={model.id} onClick={() => chooseModel(model)} className={`rounded-md border p-4 text-left ${active ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent"}`}><div className="flex justify-between"><p className="font-semibold">{model.label}</p>{active && <CheckCircle className="h-5 w-5" />}</div><p className={`mt-2 text-sm leading-6 ${active ? "text-primary" : "text-muted-foreground"}`}>{t(model.reason)}</p></button>; })}</CardContent>
    </Card>
    <Card hidden={newTask && step !== 2} id="step-2" tabIndex={-1} className="scroll-mt-36 border-0 shadow-none"><CardHeader><CardTitle className="flex items-center gap-2"><Database className="h-5 w-5" />{t('config.title.dataset')}</CardTitle><CardDescription>{t("config.dataset.description")}</CardDescription></CardHeader>
      <CardContent className="space-y-2">{datasetError && <p className="text-sm text-destructive">{datasetError}</p>}{datasetsForModel.map((dataset) => { const active = dataset.name === config.datasetName; const duplicate = datasetsForModel.filter(other => (other.collectionName || other.name) === (dataset.collectionName || dataset.name) && other.version === dataset.version).length > 1; return <button key={dataset.id} onClick={() => chooseDataset(dataset)} className={`w-full rounded-md border p-4 text-left ${active ? "border-foreground bg-accent" : "hover:bg-accent/60"}`}><div className="flex flex-wrap justify-between gap-2"><span className="break-all font-medium">{dataset.collectionName || dataset.name}{dataset.version ? ` · v${dataset.version}` : ""}{duplicate && ` · ${dataset.collectionId?.slice(0, 8) || dataset.id.slice(0, 8)}`}</span>{active && <StatusBadge tone="success">{t('config.selected')}</StatusBadge>}</div><p className="mt-1 text-xs text-muted-foreground">{dataset.images.toLocaleString()} {t('config.images')} - {dataset.canonicalTask ?? dataset.datasetTask ?? "dataset"} - {dataset.canonicalFormat ?? "source"}</p></button>; })}{datasetsForModel.length === 0 && <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{t("tasks.dataset.empty")} <Link className="underline" href="/dataset">{thai ? "จัดการชุดข้อมูล" : "Manage datasets"}</Link></p>}</CardContent>
    </Card>
    <Card hidden={newTask && step !== 3} id="step-3" tabIndex={-1} className="scroll-mt-36 border-0 shadow-none"><CardHeader><CardTitle>{t('config.title.run')}</CardTitle><CardDescription>{t("config.run.description")}</CardDescription></CardHeader>
      <CardContent className="grid gap-5 md:grid-cols-2 lg:grid-cols-3"><div className="space-y-2"><Label htmlFor="task-project-name">{t('config.projectName')}</Label><Input id="task-project-name" value={config.projectName} onChange={(event) => update("projectName", event.target.value)} /></div><ExecutionSelector value={config.execution} onAvailabilityChange={setComputeAvailability} onChange={(execution) => onChange({ ...config, execution, device: execution.mode === 'cpu' ? 'cpu' : '0', deviceSelection: execution.mode === 'auto' ? 'auto' : 'manual' })} />{catalog.common_params.filter((spec) => ['epochs', 'batch_size'].includes(spec.key)).map((spec) => <ParamInput key={spec.key} modelType={selectedModel.id} spec={spec} value={commonValue(spec)} error={fieldErrors[spec.key]} onChange={(value) => updateCommon(spec, value)} />)}</CardContent>
    </Card>
    <Card hidden={newTask && step !== 3} className="border-0 shadow-none"><CardHeader><CardTitle>{t('config.title.parameters')}: {selectedModel.label}</CardTitle><CardDescription>{t("config.params.description")}</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">{basicModelParams.map((spec) => <ParamInput key={spec.key} modelType={selectedModel.id} spec={spec} value={config.params[spec.key] ?? spec.default} error={fieldErrors[spec.key]} onChange={(value) => updateParam(spec.key, value)} />)}</div>
        {(advancedCommonParams.length > 0 || advancedModelParams.length > 0) && <details className="border-t pt-4"><summary className="cursor-pointer text-sm font-medium">{t('config.advanced')}{[...advancedCommonParams, ...advancedModelParams].some(spec => fieldErrors[spec.key]) && <span className="ml-2 text-destructive">{language === 'th' ? 'มีค่าที่ต้องแก้ไข' : 'Values need attention'}</span>}</summary><p className="mt-2 text-xs text-muted-foreground">{t('config.advanced.description')}</p><div className="mt-4 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{advancedCommonParams.map((spec) => <ParamInput key={spec.key} modelType={selectedModel.id} spec={spec} value={commonValue(spec)} error={fieldErrors[spec.key]} onChange={(value) => updateCommon(spec, value)} />)}{advancedModelParams.map((spec) => { const locked = datasetControlsMasks && ['num_classes', 'ignore_index'].includes(spec.key); const value = locked ? (spec.key === 'num_classes' ? Number(labelSchema?.numClasses) : 255) : config.params[spec.key] ?? spec.default; return <ParamInput key={spec.key} modelType={selectedModel.id} spec={spec} value={value} error={fieldErrors[spec.key]} disabled={locked} onChange={(next) => updateParam(spec.key, next)} />; })}</div></details>}
      </CardContent>
    </Card>
    <Card hidden={newTask && step !== 4} id="step-4" tabIndex={-1} className="scroll-mt-36"><CardHeader><div className="flex flex-wrap justify-between gap-3"><div><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" />{thai?"ตรวจหน่วยความจำ":"Memory Safety"}</CardTitle><CardDescription>{t("Helps prevent memory errors before training starts.")}</CardDescription></div><StatusBadge tone={!memory ? "neutral" : memory.ok && memory.warnings.length === 0 ? "success" : "warning"}>{t(memoryStatus)}</StatusBadge></div></CardHeader>
      <CardContent className="space-y-4">
        {!memory && <p role="status" className="text-sm text-muted-foreground">{parametersInvalid ? (language === 'th' ? 'แก้ไขค่าพารามิเตอร์ก่อนตรวจหน่วยความจำ' : 'Correct invalid parameters before checking memory.') : t(preview ? "config.memory.retry" : "config.memory.checking")}</p>}
        {memory && <div className="flex flex-wrap gap-2"><Badge variant="secondary">{memory.device}</Badge><Badge variant="secondary">{thai?"ภาพต่อขั้น":"Batch size"} {memory.batchSize}</Badge></div>}
        {memory && (
          <div className={`flex items-start gap-2 rounded-md border p-3 text-sm ${memory.ok && memory.isWithinLimit ? "border-emerald-500/40 bg-emerald-500/10" : "border-amber-500/40 bg-amber-500/10"}`}>
            {memory.isWithinLimit ? <ShieldCheck aria-hidden="true" className="h-5 w-5 shrink-0" /> : <TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0" />}
            <div className="min-w-0">
              <p>
                {config.execution.mode === 'cpu' ? t('config.memory.cpu') : t("config.vram.estimate")
                  .replace("{estimated}", memory.estimatedVramMb.toLocaleString())
                  .replace("{limit}", memory.safeLimitMb.toLocaleString())}
                {config.execution.mode !== 'cpu' && !memory.isWithinLimit && <span className="ml-1 font-medium">{t("config.vram.over")}</span>}
              </p>
              {config.execution.mode !== 'cpu' && memory.warnings.includes(VRAM_ESTIMATE_WARNING) && <p className="mt-1 text-xs leading-5 text-muted-foreground">{t(VRAM_ESTIMATE_WARNING)}</p>}
              {memoryMessages.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-5">{memoryMessages.map((item) => <li key={item}>{memoryMessage(item, language === 'th')}</li>)}</ul>}
            </div>
          </div>
        )}
        {preview && !memory && !parametersInvalid && <Button variant="outline" onClick={() => { setResourcePreview(null); setResourceCheckAttempt((attempt) => attempt + 1); }}><RefreshCw className="h-4 w-4" />{t("config.memory.retryButton")}</Button>}
        {changes.length > 0 && <div className="space-y-2"><p className="text-xs text-muted-foreground">{changes.map(([k,v]) => `${k}: ${current[k] ?? "-"} → ${v}`).join(" · ")}</p><Button variant="outline" onClick={() => { const next = { ...config, params: { ...config.params } }; for (const [key, value] of Object.entries(selectedModel.safe_defaults ?? {})) { next.params[key] = value; if (key === "batch_size") next.batchSize = Number(value); if (key === "workers") next.workers = Number(value); if (key === "amp") next.amp = Boolean(value); } onChange(next); }}>{t('Apply safe settings')}</Button></div>}</CardContent>
    </Card>
    {newTask && step===4 && <p className="text-sm">{selectedModel.label} · {config.epochs} {thai?"รอบ":"epochs"}</p>}
    <div className="flex flex-wrap items-center justify-end gap-2 pb-8">
      {newTask && step>0 && <Button variant="ghost" onClick={()=>{setStep(step-1);window.scrollTo(0,0)}}>{thai?"ย้อนกลับ":"Back"}</Button>}
      {newTask && step<4 && <Button onClick={()=>{setStep(step+1);window.scrollTo(0,0)}} disabled={step===2 && !selectedDataset || step===3 && parametersInvalid}>{thai?"ถัดไป":"Next"}</Button>}
      {(!newTask || step===4 || step===2 && !selectedDataset || step===3 && parametersInvalid) && trainBlockReason && <p role="status" className="self-center text-sm text-muted-foreground">{t(trainBlockReason)}</p>}
      <Button variant="outline" size="lg" onClick={() => void onSave().catch(() => undefined)} disabled={parametersInvalid || saveState === "saving" || saveState === "saved"}>
        {saveState === "saving" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{t('config.save.button')}
      </Button>
      <Button className={newTask && step<4?"hidden":""} size="lg" onClick={onTrain} disabled={starting || saveState !== "saved" || !config.datasetName || !memory?.ok || !['ready', 'busy'].includes(readiness)}>{starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}{t('config.train.button')}</Button>
    </div>
  </div>;
}
