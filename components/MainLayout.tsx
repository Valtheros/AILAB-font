"use client";

import { Navbar } from "@/components/Navbar";
import { Sidebar, MobileMenuButton } from "@/components/Sidebar";
import { AuthGate } from "@/components/auth/auth-gate";
import { Suspense, useState, useCallback, useRef } from "react";

interface MainLayoutProps {
  children: React.ReactNode;
  showSidebar?: boolean;
}

export function MainLayout({ children, showSidebar = true }: MainLayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const closeSidebar = useCallback(() => {
    setSidebarOpen(false);
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Navbar
        mobileMenuButton={
          showSidebar ? (
            <MobileMenuButton onClick={() => setSidebarOpen(true)} buttonRef={menuButtonRef} />
          ) : null
        }
      />
      {showSidebar && <Suspense fallback={null}><Sidebar collapsed={collapsed} toggle={() => setCollapsed(!collapsed)} isOpen={sidebarOpen} onClose={closeSidebar} menuButtonRef={menuButtonRef} /></Suspense>}
      <main
        className={`pt-16 transition-[padding] duration-300 ${
          showSidebar ? collapsed ? "lg:pl-20" : "lg:pl-64" : ""
        }`}
      >
        <div className="min-h-[calc(100vh-4rem)] p-4 md:p-6 xl:p-8">
          <Suspense fallback={null}>
            <AuthGate>{children}</AuthGate>
          </Suspense>
        </div>
      </main>
    </div>
  );
}
