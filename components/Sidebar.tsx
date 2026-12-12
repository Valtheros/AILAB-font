"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, PanelLeft,
  Database,
  Tags,
  ListTodo,
  Menu,
  UserRound,
  ShieldCheck,
  HardDrive,
  X,
  BookOpenCheck,
  Rocket,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useEffect, type RefObject } from "react";
import { authClient } from "@/lib/auth-client";
import { useLanguage } from "@/components/language-provider";

const adminNavItem = {
  title: "Admin",
  href: "/admin/users",
  icon: ShieldCheck,
};

interface SidebarProps {
  collapsed?: boolean;
  toggle?: () => void;
  isOpen: boolean;
  onClose: () => void;
  menuButtonRef: RefObject<HTMLButtonElement | null>;
}

export function Sidebar({ collapsed, toggle, isOpen, onClose, menuButtonRef }: SidebarProps) {
  const pathname = usePathname().replace(/^\/th(?=\/|$)/, "");
  const { data: session } = authClient.useSession();
  const { language } = useLanguage();
  const thai = language === "th";
  const isAdmin = (session?.user as { role?: string } | undefined)?.role === "admin";
  const visibleNavItems = [
    { title: thai ? "ภาพรวม" : "Dashboard", href: "/dashboard", icon: LayoutDashboard },
    { title: "Annotation", href: "/annotate", icon: Tags },
    { title: thai ? "ชุดข้อมูล" : "Dataset", href: "/dataset", icon: Database },
    { title: thai ? "งานเทรน" : "Tasks", href: "/tasks", icon: ListTodo },
    { title: "Model Apps", href: "/apps", icon: Rocket },
    { title: thai ? "บัญชีและตั้งค่า" : "Account", href: "/account", icon: UserRound },
    { title: thai ? "พื้นที่จัดเก็บ" : "Storage", href: "/account#storage", icon: HardDrive },
    { title: thai ? "คู่มือ" : "Guide", href: "/guide", icon: BookOpenCheck },
    ...(isAdmin ? [adminNavItem, { title: 'Compute', href: '/admin/compute', icon: ShieldCheck },
      { title: thai ? 'พื้นที่ผู้ใช้' : 'User storage', href: '/admin/storage', icon: HardDrive }] : []),
  ];

  // Close mobile sidebar when route changes
  useEffect(() => {
    onClose();
  }, [pathname, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => { if (desktop.matches) onClose(); };
    closeOnDesktop();
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [isOpen, onClose]);

  const navigation = <nav aria-label={thai ? "เมนูหลัก" : "Main navigation"} className="flex-1 space-y-1 overflow-y-auto p-3">
    {visibleNavItems.map((item) => {
      const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
      return <Link key={item.href} title={item.title} href={item.href} onClick={onClose} aria-current={isActive ? "page" : undefined}
        className={cn("flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm font-medium transition-colors",
          isActive ? "border-primary/20 bg-primary/10 text-primary" : "border-transparent text-muted-foreground hover:border-border hover:bg-accent hover:text-accent-foreground")}>
        <item.icon className="h-5 w-5 shrink-0" /><span>{item.title}</span>
      </Link>;
    })}
  </nav>;

  const label = collapsed ? (thai ? "ขยายเมนู" : "Expand menu") : (thai ? "ย่อเมนู" : "Collapse menu");
  return (
    <>
      <aside className={cn("fixed left-0 top-16 z-40 hidden h-[calc(100vh-4rem)] border-r bg-card lg:flex lg:flex-col",collapsed ? "w-20 [&_a]:justify-center [&_span]:sr-only" : "w-64")}>
        {navigation}
        <Button className="m-4" size="icon" variant="ghost" title={label} aria-label={label} onClick={toggle}><PanelLeft /></Button>
      </aside>
      <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent showCloseButton={false} aria-describedby={undefined}
          onCloseAutoFocus={(event) => { event.preventDefault(); if (!window.matchMedia("(min-width: 1024px)").matches) menuButtonRef.current?.focus(); }}
          className="left-0 top-0 flex h-[100dvh] w-64 max-w-[85vw] translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0">
          <DialogTitle className="sr-only">{language === "th" ? "เมนู" : "Menu"}</DialogTitle>
          <div className="flex items-center justify-end p-3">
            <Button variant="ghost" size="icon" onClick={onClose} aria-label={language === "th" ? "ปิดเมนู" : "Close menu"}><X className="h-5 w-5" /></Button>
          </div>
          {navigation}
        </DialogContent>
      </Dialog>
    </>
  );
}

// Mobile menu button component
export function MobileMenuButton({ onClick, buttonRef }: { onClick: () => void; buttonRef: RefObject<HTMLButtonElement | null> }) {
  const { language } = useLanguage();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onClick}
      ref={buttonRef}
      className="lg:hidden"
      aria-label={language === "th" ? "เปิดเมนู" : "Open menu"}
    >
      <Menu className="h-5 w-5" />
    </Button>
  );
}
