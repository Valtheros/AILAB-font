"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ListTodo, TriangleAlert } from "lucide-react";
import { MainLayout } from "@/components/MainLayout";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/workspace/empty-state";
import { LoadingState } from "@/components/workspace/loading-state";
import { PageHeader } from "@/components/workspace/page-header";
import { TaskConfiguration } from "@/components/tasks/task-configuration";
import { TaskRun } from "@/components/tasks/task-run";
import { apiBaseUrl } from "@/lib/api";
import { computeMessage } from "@/lib/compute";
import { defaultConfig, taskConfig, taskDraftPayload, type TrainingConfig, type TrainingTask } from "@/lib/trainingConfig";
import { useLanguage } from "@/components/language-provider";

const API_URL = apiBaseUrl();

export default function TaskDetailPage() {
  return <MainLayout><TaskDetailWorkspace /></MainLayout>;
}

function TaskDetailWorkspace() {
  const { taskId } = useParams<{ taskId: string }>();
  const router = useRouter();
  const { t, language } = useLanguage();
  const [task, setTask] = useState<TrainingTask | null>(null);
  const [config, setConfig] = useState<TrainingConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<"unsaved" | "saved" | "saving" | "error">(
    taskId === "new" ? "unsaved" : "saved",
  );
  const [starting, setStarting] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const latestConfig = useRef<TrainingConfig | null>(null);
  const persistedTaskId = useRef<string | null>(taskId === "new" ? null : taskId);
  const loadController = useRef<AbortController | null>(null);
  const saveController = useRef<AbortController | null>(null);
  const savedPayload = useRef<string | null>(null);

  const load = useCallback(async () => {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoading(true);
    const id = taskId === 'new' ? persistedTaskId.current ?? taskId : taskId;
    if (id === "new") {
      const next = { ...defaultConfig, params: { ...defaultConfig.params } };
      latestConfig.current = next;
      savedPayload.current = null;
      setConfig(next);
      setTask(null);
      setLoading(false);
      return;
    }
    try {
      const response = await fetch(`${API_URL}/api/tasks/${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal });
      const data = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(data.detail || "Task not found");
      setTask(data);
      if (data.status === "draft") {
        const next = taskConfig(data);
        latestConfig.current = next;
        savedPayload.current = JSON.stringify(taskDraftPayload(next));
        setConfig(next);
        setSaveState("saved");
        setDirty(false);
      }
      setError("");
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : "Could not load task");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Start loading the selected task on mount.
    void load();
    return () => {
      loadController.current?.abort();
      saveController.current?.abort();
      saveController.current = null;
    };
  }, [load]);
  useEffect(() => {
    if (taskId !== "new") persistedTaskId.current = taskId;
  }, [taskId]);
  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const guardInternalLinks = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.href === window.location.href) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingHref(`${url.pathname}${url.search}${url.hash}`);
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    document.addEventListener("click", guardInternalLinks, true);
    return () => {
      window.removeEventListener("beforeunload", warnBeforeUnload);
      document.removeEventListener("click", guardInternalLinks, true);
    };
  }, [dirty]);

  const save = useCallback(async (next: TrainingConfig) => {
    if (saveController.current) return;
    const controller = new AbortController();
    saveController.current = controller;
    const payload = JSON.stringify(taskDraftPayload(next));
    setSaveState("saving");
    setError("");
    try {
      let id = persistedTaskId.current;
      if (!id) {
        const createResponse = await fetch(`${API_URL}/api/tasks`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ display_name: next.projectName.trim() || "cv_run" }),
          signal: controller.signal,
        });
        const created = await createResponse.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!createResponse.ok) throw new Error(computeMessage(created.code, language === 'th', created.detail || "Could not create task"));
        if (typeof created.id !== "string" || !created.id) throw new Error("Task service returned an invalid task ID");
        id = created.id;
        persistedTaskId.current = id;
      }
      if (!id) throw new Error("Could not create task");
      const response = await fetch(`${API_URL}/api/tasks/${encodeURIComponent(id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: payload,
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(computeMessage(data.code, language === 'th', data.detail || "Could not save task"));
      setTask(data);
      savedPayload.current = payload;
      const unchanged = latestConfig.current !== null && JSON.stringify(taskDraftPayload(latestConfig.current)) === payload;
      setSaveState(unchanged ? "saved" : "unsaved");
      setDirty(!unchanged);
      // Changing the URL reloads the draft; defer it while newer local edits exist.
      if (taskId === "new" && unchanged) window.history.replaceState(window.history.state, "", `${window.location.pathname.startsWith("/th/") ? "/th" : ""}/tasks/${id}`);
    } catch (caught) {
      if (controller.signal.aborted) return;
      setSaveState("error");
      setError(caught instanceof Error ? caught.message : "Could not save task");
      throw caught;
    } finally {
      if (saveController.current === controller) saveController.current = null;
    }
  }, [taskId, language]);

  const changeConfig = (next: TrainingConfig, markDirty = true) => {
    setConfig(next); latestConfig.current = next; setError("");
    if (!markDirty) return;
    const changed = savedPayload.current === null || JSON.stringify(taskDraftPayload(next)) !== savedPayload.current;
    setDirty(Boolean(saveController.current) || changed);
    if (!saveController.current) setSaveState(changed ? "unsaved" : "saved");
  };

  const train = async () => {
    const current = latestConfig.current;
    if (!current) return;
    setStarting(true); setError("");
    try {
      const id = persistedTaskId.current;
      if (!id || saveController.current || saveState !== "saved" || JSON.stringify(taskDraftPayload(current)) !== savedPayload.current) throw new Error("Save the task before training");
      const response = await fetch(`${API_URL}/api/tasks/${encodeURIComponent(id)}/start`, { method: "POST" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(computeMessage(data.code, language === 'th', data.detail || "Could not start training"));
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start training");
    } finally {
      setStarting(false);
    }
  };

  return <><div className="space-y-6">
    <PageHeader title={task?.displayName || (taskId === "new" ? (language === "th" ? "สร้างงานเทรน" : "New Training Task") : (language === "th" ? "งานเทรน" : "Training Task"))} description={t(!task || task.status === "draft" ? "tasks.draft.description" : "tasks.run.description")} actions={<Button asChild variant="outline" size="sm"><Link href="/tasks"><ArrowLeft className="h-4 w-4" />{language === "th" ? "งานเทรน" : "Tasks"}</Link></Button>} />
    {error && <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
    {loading ? <LoadingState icon={ListTodo} title={language === "th" ? "กำลังโหลดงานเทรน" : "Loading task"} description={language === "th" ? "กำลังตรวจสอบสถานะล่าสุด" : "Checking the latest status"} />
      : taskId !== "new" && !task ? <EmptyState icon={TriangleAlert} title="Task unavailable" description="This task does not exist or belongs to another user." />
      : (!task || task.status === "draft") && config ? <TaskConfiguration newTask={taskId === "new"} config={config} onChange={changeConfig} onSave={() => save(config)} onTrain={train} saveState={saveState} starting={starting} />
      : task ? <TaskRun key={task.id} task={task} onRefresh={load} /> : null}
  </div>
    <AlertDialog open={Boolean(pendingHref)} onOpenChange={(open) => !open && setPendingHref(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Unsaved task</AlertDialogTitle>
          <AlertDialogDescription>{t("tasks.unsaved.description")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Stay</AlertDialogCancel>
          <AlertDialogAction onClick={() => {
            const href = pendingHref;
            setPendingHref(null);
            setDirty(false);
            if (href) router.push(href);
          }}>Leave without saving</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
