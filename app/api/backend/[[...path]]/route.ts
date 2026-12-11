import { headers } from "next/headers";
import { type NextRequest } from "next/server";
import { auth } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ path?: string[] }>;
};

const forwardedRequestHeaders = [
  "accept",
  "accept-language",
  "content-type",
  "range",
  "idempotency-key",
];

const blockedResponseHeaders = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "transfer-encoding",
]);

function backendBaseUrl() {
  const value =
    process.env.BACKEND_INTERNAL_URL ??
    process.env.NEXT_PUBLIC_BACKEND_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    "http://localhost:8000";
  return value.startsWith("/") ? "http://localhost:8000" : value.replace(/\/$/, "");
}

function buildBackendRequestHeaders(request: NextRequest, session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>) {
  const requestHeaders = new Headers();

  for (const header of forwardedRequestHeaders) {
    const value = request.headers.get(header);
    if (value) {
      requestHeaders.set(header, value);
    }
  }

  requestHeaders.set("x-user-id", session.user.id);
  requestHeaders.set("x-user-email", session.user.email);
  if (process.env.BACKEND_INTERNAL_TOKEN) {
    requestHeaders.set("x-internal-token", process.env.BACKEND_INTERNAL_TOKEN);
  }

  return requestHeaders;
}

async function proxyBackend(request: NextRequest, context: RouteContext) {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  if (!session) {
    return Response.json({ detail: "Authentication required" }, { status: 401 });
  }
  if ((session.user as { banned?: boolean | null }).banned === true) {
    return Response.json({ detail: "Account is disabled" }, { status: 403 });
  }
  if (!session.user.emailVerified) {
    return Response.json(
      { detail: "Email verification required" },
      { status: 403 }
    );
  }

  const params = await context.params;
  const rawSegments = params.path ?? [];
  if (rawSegments[0] === "") {
    return Response.json({ detail: "Invalid backend path" }, { status: 400 });
  }
  const segments = rawSegments.filter((segment) => segment.length > 0);
  const path = `/${segments.map(encodeURIComponent).join("/")}`;
  const baseUrl = new URL(backendBaseUrl());
  const target = new URL(path, baseUrl);
  if (target.origin !== baseUrl.origin || path.startsWith("//")) {
    return Response.json({ detail: "Invalid backend path" }, { status: 400 });
  }
  target.search = request.nextUrl.search;

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers: buildBackendRequestHeaders(request, session),
      body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
      cache: "no-store",
      duplex: "half",
    } as RequestInit & { duplex?: "half" });
  } catch {
    return Response.json({ detail: "Backend service unavailable" }, { status: 502 });
  }

  const responseHeaders = new Headers(upstream.headers);
  for (const header of blockedResponseHeaders) {
    responseHeaders.delete(header);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const GET = proxyBackend;
export const POST = proxyBackend;
export const PUT = proxyBackend;
export const PATCH = proxyBackend;
export const DELETE = proxyBackend;
