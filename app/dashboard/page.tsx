"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Database,
  ListTodo,
} from "lucide-react";
import { MainLayout } from "@/components/MainLayout";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PageHeader } from "@/components/workspace/page-header";
import { StatusBadge, type StatusTone } from "@/components/workspace/status-badge";
import { useLanguage } from "@/components/language-provider";
import { LoadingState } from "@/components/workspace/loading-state";
import { apiBaseUrl } from "@/lib/api";

const API_URL = apiBaseUrl();

const quickActions = [
  {
    title: "Manage datasets",
    descriptionKey: "dashboard.action.upload.description",
    href: "/dataset",
    icon: Database,
  },
  {
    title: "Open tasks",
    descriptionKey: "dashboard.action.config.description",
    href: "/tasks",
    icon: ListTodo,
  },
];

interface Dataset {
  id: string;
  name: string;
  images: number;
  classes: string[];
  classesKnown?: boolean;
  size: string;
  createdAt: string;
}

interface TrainingRun {
  id: string;
  displayName: string;
  modelName?: string;
  datasetName?: string;
  status?: string;
  runSlug?: string;
  epochs: number;
  updatedAt: number | string;
}

function formatDate(value: number | string, locale: string) {
  const date = new Date(typeof value === "number" ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString(locale);
}

function statusTone(status: string): StatusTone {
  if (["running", "started", "completed", "exited"].includes(status)) return "success";
  if (["queued", "stopping", "stopped", "cancelled"].includes(status)) return "warning";
  if (status === "failed") return "danger";
  return "neutral";
}

export default function DashboardPage() {
  return <MainLayout><DashboardWorkspace /></MainLayout>;
}

function DashboardWorkspace() {
  const { language, t } = useLanguage();
  const [datasets, setDatasets] = useState<Dataset[] | null>(null);
  const [runs, setRuns] = useState<TrainingRun[] | null>(null);
  const th = language === "th";
  const [apps,setApps] = useState<number>();
  const [storage,setStorage] = useState<string>();
  const [epoch,setEpoch] = useState<number>();
  const active = runs?.filter(r=>["queued","running","started","stopping","recovery_pending"].includes(r.status || "")) ?? [];
  const running = active.find(r=>r.status==="running" || r.status==="started");
  const [datasetError, setDatasetError] = useState(false);
  const [runError, setRunError] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/api/datasets`)
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((data: { datasets?: Dataset[] }) =>
        setDatasets(
          [...(data.datasets ?? [])].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0) || a.id.localeCompare(b.id)),
        ),
      )
      .catch(() => setDatasetError(true));

    const refresh = () => fetch(`${API_URL}/api/tasks`)
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((data: { tasks?: TrainingRun[] }) => setRuns(data.tasks ?? []))
      .then(()=>setRunError(false)).catch(() => setRunError(true));
    void refresh();
    const timer = setInterval(()=>{if(!document.hidden) void refresh()},30000);
    fetch(API_URL+"/api/model-apps").then(r=>r.json()).then(data=>setApps(data.apps?.length)).catch(()=>{});
    fetch(API_URL+"/api/storage").then(r=>r.json()).then(data=>{
      if(data.limitBytes) setStorage((data.usedBytes/2**30).toFixed(1)+" / "+(data.limitBytes/2**30).toFixed(1)+" GiB");
    }).catch(()=>{});
    return ()=>clearInterval(timer);
  }, []);

  useEffect(()=>{
    const slug=running?.runSlug;
    if(!slug)return;
    const controller = new AbortController();
    fetch(API_URL+"/api/metrics/"+encodeURIComponent(slug),{signal:controller.signal})
      .then(r=>r.json()).then(data=>{if(!controller.signal.aborted)setEpoch(data.metrics?.at(-1)?.epoch)}).catch(()=>{});
    return ()=>controller.abort();
  },[running]);
  return (
    <>
      <div className="flex flex-col gap-6">
        <div className="order-1">
          <PageHeader
            title={th?"ภาพรวม":"Dashboard"}
            description={t("dashboard.header.description")}
          />
        </div>

        <section className="order-1 grid grid-cols-2 gap-4 border-y py-4 md:grid-cols-4">
          {[
            [th?"ชุดข้อมูล":"Datasets",datasets?.length,"/dataset"],
            [th?"เทรนสำเร็จ":"Completed runs",runs?.filter(r=>r.status==="completed").length,"/tasks"],
            ["Model Apps",apps,"/apps"],[th?"พื้นที่ใช้ไป":"Storage",storage,"/account#storage"]
          ].map(([title,value,href])=><Link key={href} href={String(href)} className="text-sm text-muted-foreground hover:underline">{title}<strong className="mt-1 block text-lg text-foreground">{value ?? "..."}</strong></Link>)}
        </section>
        {active.length>0 && <section className="order-1 space-y-2">
          <h2 className="font-semibold">{th?"งานที่กำลังดำเนินการ":"Active tasks"}</h2>
          {active.map(run=><Link key={run.id} href={"/tasks/"+run.id} className="flex flex-wrap justify-between gap-2 border-b py-2 text-sm">
            <span className="break-all">{run.displayName}</span>
            <span>{run.status==="queued" && th?"รอคิว":run.status} {run === running && epoch!=null && <>{epoch}/{run.epochs} <progress max={run.epochs} value={epoch}/></>}</span>
          </Link>)}
        </section>}
        {datasets?.length===0 && runs?.length===0 && <Link className="order-1 font-medium text-primary" href="/guide">{th?"เริ่มสร้างโมเดลแรก: เตรียมภาพ → นำเข้า → เทรน → ทดสอบ":"First model: Prepare images → Import → Train → Test"}</Link>}
        <section className="order-3 grid gap-4 md:order-2 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Database className="h-5 w-5" />
                {th?"ชุดข้อมูลล่าสุด":"Recent Datasets"}
              </CardTitle>
              <CardDescription>{t("dashboard.recent.datasets.description")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {datasetError ? (
                <p className="text-sm text-muted-foreground">{t("dashboard.recent.datasets.error")}</p>
              ) : datasets === null ? (
                <LoadingState compact icon={Database} title={t("dashboard.recent.loading")} />
              ) : datasets.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("dashboard.recent.datasets.empty")}</p>
              ) : (
                datasets.slice(0, 3).map((dataset) => (
                  <div className="border-b py-3" key={dataset.id}>
                    <div className="flex items-start justify-between gap-3">
                      <p className="break-words text-sm font-medium">{dataset.name}</p>
                      <span className="shrink-0 text-xs text-muted-foreground">{dataset.size}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {dataset.images.toLocaleString()} {t("dashboard.recent.images")} · {dataset.classesKnown === false ? (language === "th" ? "ยังไม่ทราบจำนวนคลาส" : "Class count not yet known") : `${dataset.classes.length} ${t("dashboard.recent.classes")}`} · {formatDate(dataset.createdAt, language === "th" ? "th-TH" : "en-US")}
                    </p>
                  </div>
                ))
              )}
              <Link className="inline-flex items-center gap-2 text-sm font-medium hover:underline" href="/dataset">
                {th?"ดูชุดข้อมูลทั้งหมด":"View all datasets"} <ArrowRight className="h-4 w-4" />
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Activity className="h-5 w-5" />
                {th?"งานล่าสุด":"Recent Tasks"}
              </CardTitle>
              <CardDescription>{t("dashboard.recent.runs.description")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {runError ? (
                <p className="text-sm text-muted-foreground">{t("dashboard.recent.runs.error")}</p>
              ) : runs === null ? (
                <LoadingState compact icon={Activity} title={t("dashboard.recent.loading")} />
              ) : runs.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("dashboard.recent.runs.empty")}</p>
              ) : (
                runs.slice(0, 3).map((run) => {
                  const status = run.status || "unknown";
                  return (
                    <Link href={`/tasks/${run.id}`} className="block border-b py-3 hover:bg-accent" key={run.id}>
                      <div className="flex items-start justify-between gap-3">
                        <p className="break-words text-sm font-medium">{run.displayName}</p>
                        <StatusBadge tone={statusTone(status)}>{t(status)}</StatusBadge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {run.modelName || t("dashboard.recent.unknownModel")} · {run.datasetName || t("dashboard.recent.noDataset")} · {formatDate(run.updatedAt, language === "th" ? "th-TH" : "en-US")}
                      </p>
                    </Link>
                  );
                })
              )}
              <Link className="inline-flex items-center gap-2 text-sm font-medium hover:underline" href="/tasks">
                {th?"ดูงานทั้งหมด":"View all tasks"} <ArrowRight className="h-4 w-4" />
              </Link>
            </CardContent>
          </Card>
        </section>

        <Card className="order-2 md:order-3">
          <CardHeader>
            <CardTitle>{th?"ทางลัด":"Quick Actions"}</CardTitle>
            <CardDescription>{t("dashboard.quick.description")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {quickActions.map(({ descriptionKey, href, icon: Icon, title }) => (
              <Link
                className="group rounded-md p-3 transition-colors hover:bg-accent"
                href={href}
                key={href}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-md border border-border">
                    <Icon className="h-4 w-4" />
                  </span>
                  <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                </div>
                <h2 className="mt-2 text-sm font-semibold">{th ? href === "/dataset" ? "จัดการชุดข้อมูล" : "เปิดงานเทรน" : title}</h2>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">{t(descriptionKey)}</p>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
