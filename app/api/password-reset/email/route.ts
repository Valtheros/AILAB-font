import { type NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { authUserExistsByEmail } from "@/lib/auth-database";
import { forgotPasswordRequestSchema } from "@/lib/auth-validation";
import { getRateLimitClientIpKey } from "@/lib/client-ip";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

function rateLimitResponse(retryAfter: number) {
  return NextResponse.json(
    {
      detail: "Too many reset checks. Please wait a minute and try again.",
      retryAfter,
    },
    {
      headers: {
        "Retry-After": String(retryAfter),
      },
      status: 429,
    }
  );
}

export async function POST(request: NextRequest) {
  const clientIpKey = getRateLimitClientIpKey(request);
  if (clientIpKey) {
    const ipLimit = await checkRateLimit({
      key: `password-reset-email:ip:${clientIpKey}`,
      max: 10,
      windowMs: 60_000,
    });
    if (ipLimit.limited) {
      return rateLimitResponse(ipLimit.retryAfter);
    }
  }

  const body = await request.json().catch(() => null);
  const result = forgotPasswordRequestSchema.safeParse(body);

  if (!result.success) {
    return NextResponse.json(
      { detail: result.error.issues[0]?.message ?? "Invalid email." },
      { status: 400 }
    );
  }

  const emailLimit = await checkRateLimit({
    key: `password-reset-email:email:${result.data.email.toLowerCase()}`,
    max: 5,
    windowMs: 60_000,
  });
  if (emailLimit.limited) {
    return rateLimitResponse(emailLimit.retryAfter);
  }

  const exists = await authUserExistsByEmail(result.data.email);
  if (exists) {
    // Dispatch asynchronously so response timing does not reveal whether the email exists.
    void Promise.resolve()
      .then(() =>
        auth.api.requestPasswordResetEmailOTP({
          body: { email: result.data.email },
          headers: request.headers,
        })
      )
      .catch((error) => {
        console.error("[password-reset] Failed to send reset OTP email:", error);
      });
  }

  return NextResponse.json({ accepted: true });
}
