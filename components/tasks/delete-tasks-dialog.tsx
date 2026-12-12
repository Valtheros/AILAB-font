"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { useLanguage } from "@/components/language-provider";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { apiBaseUrl } from "@/lib/api";
import { computeMessage } from "@/lib/compute";
import type { TrainingTask } from "@/lib/trainingConfig";

type Props = {
  tasks: TrainingTask[];
  onDeleted: (ids: Set<string>) => void;
  onClose: () => void;
};

export function DeleteTasksDialog({ tasks, onDeleted, onClose }: Props) {
  const { t, language } = useLanguage();
  const [progress, setProgress] = useState<number | null>(null);
  const [failures, setFailures] = useState<Map<string, string> | null>(null);
  const stop = useRef(false);
  const busy = progress !== null && !failures;
  const count = tasks.length;
  useEffect(() => () => { stop.current = true; }, []);

  async function confirm() {
    if (busy || failures) return;
    stop.current = false;
    setProgress(0);
    const deleted = new Set<string>();
    const errors = new Map<string, string>();
    // Serialize deletes: the backend locks resources per owner and checks each run.
    for (const task of tasks) {
      if (stop.current) break;
      try {
        const response = await fetch(`${apiBaseUrl()}/api/tasks/${encodeURIComponent(task.id)}`, {
          method: "DELETE", signal: AbortSignal.timeout(30000),
        });
        const data = await response.json().catch(() => null);
        if (response.ok && data?.status === "success") {
          deleted.add(task.id);
        } else if (response.status === 409 || response.status === 404) {
          const fallback = response.status === 404 ? t("tasks.deleteMissing") : t("tasks.deleteBlocked");
          errors.set(task.id, computeMessage(data?.code, language === "th", fallback));
        } else {
          errors.set(task.id, t("tasks.deleteUnknown"));
          break;
        }
      } catch {
        errors.set(task.id, t("tasks.deleteUnknown"));
        break;
      }
      setProgress(deleted.size + errors.size);
    }
    onDeleted(deleted);
    if (deleted.size === count) return onClose();
    for (const task of tasks) {
      if (!deleted.has(task.id) && !errors.has(task.id)) errors.set(task.id, t("tasks.deleteSkipped"));
    }
    setFailures(errors);
  }

  return (
    <AlertDialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{failures
            ? t("tasks.deleteResult").replace("{done}", String(count - failures.size)).replace("{count}", String(count))
            : count === 1 ? t("tasks.deleteOne") : t("tasks.deleteMany").replace("{count}", String(count))}</AlertDialogTitle>
          <AlertDialogDescription>{t(failures ? "tasks.deleteRemaining" : "tasks.deleteWarning")}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-[38dvh] divide-y overflow-y-auto border-y text-sm">
          {tasks.filter(task => !failures || failures.has(task.id)).map(task => (
            <li key={task.id} className="space-y-1 py-2 [overflow-wrap:anywhere]">
              <p className="font-medium">{task.displayName}</p>
              <p className="text-xs text-muted-foreground">{task.modelName || task.modelType} · {task.datasetName || t("tasks.noDataset")} · {task.id.slice(0, 8)}</p>
              {failures && <p className="text-destructive">{failures.get(task.id)}</p>}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t(failures ? "tasks.close" : "tasks.cancel")}</AlertDialogCancel>
          {!failures && <Button variant="destructive" disabled={busy} onClick={confirm}>
            {busy ? <><Loader2 className="motion-safe:animate-spin" /><span role="status">{t("tasks.deleting")} {progress}/{count}</span></>
              : <><Trash2 />{t("tasks.delete")}{count > 1 && ` (${count})`}</>}
          </Button>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
