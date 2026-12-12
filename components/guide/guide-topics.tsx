"use client";

import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/components/language-provider";

type Topic = { tab: string; title: string; id: string };

export function GuideTopics({ initial, topics, children }: {
  initial: string; topics: Topic[]; children: ReactNode;
}) {
  const { t, language } = useLanguage();
  const [tab, setTab] = useState(initial);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = topics.filter(({ title }) => (title + " " + t(title)).toLowerCase().includes(needle));
  const label = language === "th" ? "ค้นหาหัวข้อหรือโมเดล" : "Search topics or models";
  return <Tabs value={tab} onValueChange={setTab} className="gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <TabsList className="h-auto max-w-full flex-wrap">
        <TabsTrigger value="workflow">{t("Workflow")}</TabsTrigger>
        <TabsTrigger value="models">{t("Model Guide")}</TabsTrigger>
        <TabsTrigger value="datasets">{t("Dataset Layouts")}</TabsTrigger>
      </TabsList>
      <Input className="sm:max-w-xs" type="search" aria-label={label} placeholder={label}
        value={query} onChange={event => setQuery(event.target.value)} />
    </div>
    {needle && <div className="divide-y border-y text-sm">
      {!matches.length && <p role="status" className="py-3">{language === "th" ? "ไม่พบหัวข้อ" : "No matching topics"}</p>}
      {matches.map(topic => <button key={topic.id} className="block w-full py-3 text-left hover:text-primary"
        onClick={() => {
          setTab(topic.tab);
          setQuery("");
          requestAnimationFrame(() => {
            const element = document.getElementById(topic.id);
            if (element instanceof HTMLDetailsElement) element.open = true;
            element?.scrollIntoView();
          });
        }}>{t(topic.title)}</button>)}
    </div>}
    {children}
  </Tabs>;
}
