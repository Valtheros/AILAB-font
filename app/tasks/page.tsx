"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { LayoutGrid, List, BarChart3, CalendarClock, Clock3, Cpu, Database, ListTodo, Plus, Search, Trash2, X } from "lucide-react";
import { MainLayout } from "@/components/MainLayout";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DeleteTasksDialog } from "@/components/tasks/delete-tasks-dialog";
import { CompareRunsDialog } from "@/components/tasks/compare-runs-dialog";
import { EmptyState } from "@/components/workspace/empty-state";
import { LoadingState } from "@/components/workspace/loading-state";
import { PageHeader } from "@/components/workspace/page-header";
import { StatusBadge, type StatusTone } from "@/components/workspace/status-badge";
import { apiBaseUrl } from "@/lib/api";
import type { TrainingTask } from "@/lib/trainingConfig";
import { useLanguage } from "@/components/language-provider";

const API_URL = apiBaseUrl();
const ACTIVE = new Set(["queued", "running", "started", "stopping", "recovery_pending"]);
type TaskTypeFilter = "all" | "image_classification" | "segmentation" | "object_detection";

function tone(status: string): StatusTone {
  if (["completed", "exited"].includes(status)) return "success";
  if (ACTIVE.has(status)) return "warning";
  if (status === "failed") return "danger";
  return "neutral";
}

function TaskCard({ list, task, onDelete, selected = false, onToggleSelect }: { list?: boolean; task: TrainingTask; onDelete: () => void; selected?: boolean; onToggleSelect?: () => void }) {
  const router = useRouter();
  const { language, t } = useLanguage();
  const updated = task.updatedAt ? new Date(task.updatedAt).toLocaleString(language === "th" ? "th-TH" : "en-GB", {
    dateStyle: "medium", timeStyle: "short",
  }) : "-";
  const model = task.modelName || task.modelType;
  const dataset = task.datasetName || t("tasks.noDataset");
  return (
    <Card className={`relative min-w-0 gap-4 p-4 pb-2 ${list ? "lg:grid lg:grid-cols-[1.2fr_1fr_1fr] lg:items-center lg:pb-4" : ""} transition-colors hover:border-foreground/40 ${selected ? "border-foreground bg-accent/50 ring-1 ring-foreground" : ""}`}>
      <div className="flex items-start gap-2">
        {onToggleSelect && (
          <label className="relative z-10 -my-2.5 -ml-3 -mr-1.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
            <input type="checkbox" checked={selected} aria-label={t("tasks.selectName").replace("{name}", task.displayName)}
              className="size-4 cursor-pointer accent-foreground" onChange={onToggleSelect} />
          </label>
        )}
        <div className="min-w-0 flex-1">
          <button type="button" className="block text-left font-semibold leading-6 [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2"
            onClick={() => router.push(`/tasks/${task.id}`)}>{task.displayName}</button>
          <p className="text-sm capitalize text-muted-foreground">{language==="th" ? ({image_classification:"จำแนกภาพ",object_detection:"ตรวจจับวัตถุ",segmentation:"แบ่งพื้นที่ภาพ"} as Record<string,string>)[task.taskType] || task.taskType : task.taskType.replaceAll("_", " ")}</p>
        </div>
        <StatusBadge className="shrink-0" tone={tone(task.status)}>{t(task.status)}</StatusBadge>
      </div>
      <dl className="mt-auto grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt className="flex items-center gap-2 text-muted-foreground"><Cpu className="size-3.5" />{t("config.title.model")}</dt>
        <dd className="truncate font-medium" title={model}>{model}</dd>
        <dt className="flex items-center gap-2 text-muted-foreground"><Database className="size-3.5" />{t("config.title.dataset")}</dt>
        <dd className="truncate font-medium" title={dataset}>{dataset}</dd>
      </dl>
      <div className="flex min-h-11 items-center justify-between gap-1 border-t text-xs text-muted-foreground">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <span>{task.epochs} {task.epochs === 1 ? "epoch" : "epochs"}</span>
          <span className="flex items-center gap-1.5"><CalendarClock className="size-3.5" />{updated}</span>
        </div>
        {!ACTIVE.has(task.status) && (
          <Button variant="ghost" size="icon" className="relative -mr-2 size-11 hover:text-destructive"
            aria-label={t("tasks.deleteName").replace("{name}", task.displayName)} title={t("tasks.delete")} onClick={onDelete}>
            <Trash2 />
          </Button>
        )}
      </div>
    </Card>
  );
}

export default function TasksPage() {
  return <MainLayout><TasksWorkspace /></MainLayout>;
}

function TasksWorkspace() {
  const { t, language } = useLanguage();
  const router = useRouter();
  const [tasks, setTasks] = useState<TrainingTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deleteTasks, setDeleteTasks] = useState<TrainingTask[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const thai = language === "th";
  const [list,setList] = useState(false);
  const [tab,setTab] = useState("all");
  const [sort,setSort] = useState("date");
  const [query, setQuery] = useState("");
  const [taskTypeFilter, setTaskTypeFilter] = useState<TaskTypeFilter>("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/api/tasks`, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(typeof data?.detail === "string" ? data.detail : "Task service is unavailable");
      setTasks(data.tasks ?? []);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load tasks");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Start the initial task request and loading state.
    void load();
  }, [load]);

  const matches = useMemo(() => {
    const search = query.trim().toLowerCase();
    return tasks.filter((task) => {
      const matchesSearch = !search || [task.displayName, task.modelName, task.modelType, task.datasetName, task.taskType]
        .some((value) => value?.toLowerCase().includes(search));
      return matchesSearch && (taskTypeFilter === "all" || task.taskType === taskTypeFilter);
    });
  }, [query, taskTypeFilter, tasks]);

  const filters = [
    ["all",thai ? "ทั้งหมด" : "All"],["draft",thai ? "แบบร่าง" : "Draft"],
    ["active",thai ? "กำลังดำเนินการ" : "Active"],["completed",thai ? "สำเร็จ" : "Completed"],
    ["failed",thai ? "ล้มเหลว" : "Failed"],["cancelled",thai ? "ยกเลิก" : "Cancelled"],
  ];
  function byStatus(task: TrainingTask, key: string) {
    return key === "all" || (key === "active" ? ACTIVE.has(task.status) : task.status === key);
  }
  const visibleTasks = matches.filter(task => byStatus(task,tab)).sort((a,b) => sort === "name" ? a.displayName.localeCompare(b.displayName)
    : sort === "model" ? (a.modelName || a.modelType).localeCompare(b.modelName || b.modelType)
    : new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
  const groups = {
    Drafts: visibleTasks.filter((task) => task.status === "draft"),
    Active: visibleTasks.filter((task) => ACTIVE.has(task.status)),
    History: visibleTasks.filter((task) => task.status !== "draft" && !ACTIVE.has(task.status)),
  };

  const selected = new Set(selectedIds);
  const selectedTasks = groups.History.filter(task => selected.has(task.id));
  const count = selectedTasks.length;
  const allSelected = count > 0 && count === groups.History.length;
  const comparable = selectedTasks.every(task => task.status === "completed" && task.runSlug && task.datasetName);
  const sameDataset = new Set(selectedTasks.map(task => task.datasetName)).size === 1;
  const canCompare = count >= 2 && count <= 4 && comparable && sameDataset;
  const compareHint = count > 4 ? t("compare.hint.maxFour")
    : !comparable ? t("compare.hint.completed")
    : count < 2 ? t("compare.hint.needTwo")
    : !sameDataset ? t("compare.hint.sameDataset") : "";

  const toggleSelect = (task: TrainingTask) => {
    setSelectedIds((current) =>
      current.includes(task.id) ? current.filter((id) => id !== task.id) : [...current, task.id],
    );
  };

  const removeDeleted = (ids: Set<string>) => {
    setTasks(current => current.filter(task => !ids.has(task.id)));
    setSelectedIds(current => current.filter(id => !ids.has(id)));
  };

  return (
    <>
      <div className="space-y-6">
        <PageHeader title={thai ? "งานเทรน" : "Tasks"} description={t("tasks.header.description")} actions={
          <Button onClick={() => router.push("/tasks/new")}>
            <Plus className="h-4 w-4" />
            {thai ? "สร้างงานเทรน" : "Add Task"}
          </Button>
        } />
        {error && <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
        {!loading && tasks.length > 0 && (
          <div className="space-y-3">
          <div className="flex flex-wrap gap-1 pb-1">{filters.map(([key,label]) => <Button key={key} size="sm" variant={tab === key ? "default":"ghost"} aria-pressed={tab === key} onClick={() => {setTab(key); setSelectedIds([]);}}>{label} ({matches.filter(task=>byStatus(task,key)).length})</Button>)}</div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1 basis-52">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                value={query}
                onChange={(event) => { setQuery(event.target.value); setSelectedIds([]); }}
                placeholder={t("tasks.filter.search")}
                aria-label="Search tasks"
              />
            </div>
            <Select value={taskTypeFilter} onValueChange={(value) => { setTaskTypeFilter(value as TaskTypeFilter); setSelectedIds([]); }}>
              <SelectTrigger className="flex-1 sm:max-w-56" aria-label="Filter tasks by task type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{thai ? "ทุกประเภทงาน" : "All task types"}</SelectItem>
                <SelectItem value="image_classification">{thai?"จำแนกภาพ":"Image Classification"}</SelectItem>
                <SelectItem value="segmentation">{thai?"แบ่งพื้นที่ภาพ":"Segmentation"}</SelectItem>
                <SelectItem value="object_detection">{thai?"ตรวจจับวัตถุ":"Object Detection"}</SelectItem>
              </SelectContent>
            </Select>
            <select className="h-9 rounded-md border bg-background px-2 text-sm" aria-label={thai ? "เรียงตาม" : "Sort"} value={sort} onChange={e=>setSort(e.target.value)}>
              <option value="date">{thai ? "ล่าสุด" : "Latest"}</option><option value="name">{thai ? "ชื่องาน" : "Name"}</option><option value="model">{thai ? "โมเดล" : "Model"}</option>
            </select>
            <Button variant="outline" size="icon" title={list ? (thai ? "ตารางการ์ด":"Grid") : (thai ? "รายการ":"List")} onClick={()=>setList(!list)}>{list ? <LayoutGrid/> : <List/>}</Button>
            </div>
            {(query || taskTypeFilter !== "all") && (
              <Button variant="ghost" size="icon" className="self-end sm:self-auto" aria-label="Clear task filters" title="Clear filters" onClick={() => { setQuery(""); setTaskTypeFilter("all"); setSelectedIds([]); }}>
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        )}
        {loading ? (
          <LoadingState icon={ListTodo} title={language === "th" ? "กำลังโหลดงานเทรน" : "Loading tasks"} description={t("tasks.loading.description")} />
        ) : tasks.length === 0 ? (
          <EmptyState icon={Clock3} title={thai ? "ยังไม่มีงานเทรน" : "No tasks yet"} description={t("tasks.empty.description")} />
        ) : visibleTasks.length === 0 ? (
          <EmptyState icon={Search} title={thai ? "ไม่พบงาน" : "No matching tasks"} description={t("tasks.filter.empty")} />
        ) : <>
          {Object.entries({ Drafts: groups.Drafts, Active: groups.Active }).map(([label, items]) => items.length > 0 && (
          <section key={label} className="space-y-3">
            <h2 className="text-lg font-semibold">{thai ? label === "Drafts" ? "แบบร่าง" : "กำลังดำเนินการ" : label}</h2>
            <div className={list ? "grid gap-2" : "grid gap-3 md:grid-cols-2 xl:grid-cols-3"}>
              {items.map((task) => <TaskCard list={list} key={task.id} task={task} onDelete={() => setDeleteTasks([task])} />)}
            </div>
          </section>
          ))}
          {groups.History.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">{t("tasks.history")} <span className="text-sm text-muted-foreground">({groups.History.length})</span></h2>
              <div className="sticky top-16 z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-y bg-background py-2">
                <div className="flex flex-wrap items-center gap-x-3 text-sm">
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium">
                    <input type="checkbox" className="size-4 cursor-pointer accent-foreground" checked={allSelected}
                      ref={el => { if (el) el.indeterminate = count > 0 && !allSelected; }}
                      onChange={event => setSelectedIds(event.target.checked ? groups.History.map(task => task.id) : [])} />
                    {tab !== "all" || query.trim() || taskTypeFilter !== "all" ? t("tasks.selectFiltered") : t("tasks.selectAll")}
                  </label>
                  {count > 0 && <>
                    <span aria-live="polite" className="text-muted-foreground">{t("compare.selected").replace("{count}", String(count))}</span>
                    <Button variant="ghost" size="sm" onClick={() => setSelectedIds([])}>{t("compare.button.clear")}</Button>
                  </>}
                </div>
                <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
                  <Button variant="outline" className="max-sm:flex-1" disabled={!canCompare} title={compareHint} onClick={() => setCompareOpen(true)}>
                    <BarChart3 />{t("compare.button.compare")}
                  </Button>
                  <Button variant={count ? "destructive" : "outline"} className="max-sm:flex-1" disabled={!count} onClick={() => setDeleteTasks(selectedTasks)}>
                    <Trash2 />{t("tasks.deleteSelected")}
                  </Button>
                </div>
                {count > 0 && compareHint && <p className="w-full text-xs text-muted-foreground">{compareHint}</p>}
              </div>
              <div className={list ? "grid gap-2" : "grid gap-3 md:grid-cols-2 xl:grid-cols-3"}>
                {groups.History.map((task) => (
                  <TaskCard list={list}
                    key={task.id}
                    task={task}
                    onDelete={() => setDeleteTasks([task])}
                    selected={selected.has(task.id)}
                    onToggleSelect={() => toggleSelect(task)}
                  />
                ))}
              </div>
            </section>
          )}
        </>}
      </div>
      {canCompare && (
        <CompareRunsDialog
          open={compareOpen}
          onOpenChange={setCompareOpen}
          datasetSlug={selectedTasks[0]?.datasetName ?? ""}
          runIds={selectedTasks.map((task) => task.id)}
        />
      )}
      {deleteTasks.length > 0 && <DeleteTasksDialog tasks={deleteTasks} onDeleted={removeDeleted} onClose={() => setDeleteTasks([])} />}
    </>
  );
}
