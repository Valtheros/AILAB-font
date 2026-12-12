import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { authHref } from "@/lib/auth-redirect";

const protectedRoutes = ["/apps", "/dashboard", "/dataset", "/tasks", "/annotate", "/admin", "/config", "/training", "/results", "/account"];

function isProtectedPath(pathname: string) {
  return protectedRoutes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const page = pathname.replace(/^\/th(?=\/|$)/, "") || "/";
  const thai = page !== pathname;
  const localized = (path: string) => "/th" + (path === "/" ? "" : path);
  const hasSessionCookie = Boolean(getSessionCookie(request));

  if (isProtectedPath(page) && !hasSessionCookie) {
    const login = authHref("login", page + search);
    return NextResponse.redirect(new URL(thai ? localized(login) : login, request.url));
  }

  const target = request.nextUrl.clone();
  if (thai) {
    if (page.startsWith("//") || !configPages.test(page)) return new NextResponse(null, {status:404});
    target.pathname = page;
    const remember = request.cookies.get("language")?.value !== "th" && !request.headers.has("next-router-prefetch");
    request.cookies.set("language", "th");
    const response = NextResponse.rewrite(target, {request:{headers:request.headers}});
    if (remember) response.cookies.set("language", "th", {path:"/",sameSite:"lax",maxAge:31536000});
    return response;
  }
  if (request.cookies.get("language")?.value === "th" && configPages.test(page)) {
    target.pathname = localized(page);
    return NextResponse.redirect(target);
  }
  return NextResponse.next();
}

const configPages = /^\/(?:$|(?:login|signup|forgot-password|auth-error|overview|guide|apps|dashboard|dataset|tasks|annotate|admin|config|training|results|account)(?:\/|$))/;
export const config = {
  matcher: ["/", "/th/:path*", "/login", "/signup", "/forgot-password", "/auth-error", "/overview", "/guide", "/apps/:path*", "/annotate/:path*", "/dashboard/:path*", "/dataset/:path*", "/tasks/:path*", "/admin/:path*", "/config/:path*", "/training/:path*", "/results/:path*", "/account/:path*"],
};
