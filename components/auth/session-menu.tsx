"use client";

import { DialogClose } from "@radix-ui/react-dialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DialogTrigger } from "@radix-ui/react-dialog";
import Link from "next/link";
import { LogIn, LogOut, Undo2, UserRound } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { authClient, signOutToHome } from "@/lib/auth-client";
import { useLanguage } from "@/components/language-provider";
import { authHref } from "@/lib/auth-redirect";

export function SessionMenu() {
  const router = useRouter();
  const { t, language } = useLanguage();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const { data: session, isPending } = authClient.useSession();

  if (isPending) {
    return (
      <Button disabled size="icon" variant="outline" aria-label={t("auth.gate.checking")}>
        <UserRound className="h-4 w-4" />
      </Button>
    );
  }

  if (!session) {
    return (
      <Button asChild size="sm" variant="outline" className="min-h-10">
        <Link href={authHref("login", `${pathname}${search ? `?${search}` : ""}`)}>
          <LogIn className="h-4 w-4" />
          {t("public.login")}
        </Link>
      </Button>
    );
  }

  const impersonatedBy = (session.session as { impersonatedBy?: string | null } | undefined)?.impersonatedBy;

  return (
    <div className="flex items-center gap-2">
      <Dialog>
        <DialogTrigger asChild><Button variant="outline" className="max-w-44 max-sm:size-9" aria-label={language === "th" ? "บัญชี" : "Account"}>
          <UserRound /><span className="hidden truncate sm:inline">{session.user.name || session.user.email}</span>
        </Button></DialogTrigger>
        <DialogContent className="max-w-sm" aria-describedby={undefined}>
          <DialogTitle className="break-all pr-6">{session.user.name || session.user.email}</DialogTitle>
          <DialogClose asChild><Button asChild variant="outline"><Link href="/account">{language === "th" ? "ตั้งค่าบัญชี" : "Account settings"}</Link></Button></DialogClose>
          <DialogClose asChild><Button asChild variant="outline"><Link href="/account#language">ภาษา / Language</Link></Button></DialogClose>
          <Button variant="ghost" onClick={signOutToHome}><LogOut />{t("public.signout")}</Button>
        </DialogContent>
      </Dialog>
      {impersonatedBy && (
        <Button
          aria-label="Stop impersonating"
          onClick={async () => {
            const adminApi = (authClient as unknown as {
              admin?: { stopImpersonating?: () => Promise<{ error?: { message?: string } | null }> };
            }).admin;
            await adminApi?.stopImpersonating?.();
            router.push("/admin/users");
            router.refresh();
          }}
          size="icon"
          variant="outline"
        >
          <Undo2 className="h-4 w-4" />
        </Button>
      )}

    </div>
  );
}
