import { NextRequest } from 'next/server';
import { beforeEach, expect, test, vi } from 'vitest';

const handler = vi.hoisted(() => vi.fn(async () => new Response('ok')));
const requestPasswordResetEmailOTP = vi.hoisted(() => vi.fn(async () => ({ success: true })));
const authUserExistsByEmail = vi.hoisted(() => vi.fn(async () => false));
const checkRateLimit = vi.hoisted(() => vi.fn(async () => ({ limited: false, retryAfter: 0 })));
vi.mock('@/lib/auth', () => ({ auth: { api: { requestPasswordResetEmailOTP } } }));
vi.mock('@/lib/auth-database', () => ({ authUserExistsByEmail }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit }));
vi.mock('better-auth/next-js', () => ({ toNextJsHandler: () => ({ GET: handler, POST: handler, PATCH: handler, PUT: handler, DELETE: handler }) }));

beforeEach(() => {
  vi.clearAllMocks();
  checkRateLimit.mockResolvedValue({ limited: false, retryAfter: 0 });
  authUserExistsByEmail.mockResolvedValue(false);
});

test('OTP check aliases are disabled while password reset still reaches Better Auth', async () => {
  const { POST } = await import('@/app/api/auth/[...all]/route');
  for (const path of ['/email-otp/check-verification-otp', '/email-otp/check-verification-otp/', '/email-otp/%63heck-verification-otp']) {
    const response = await POST(new NextRequest(`http://localhost/api/auth${path}`, { method: 'POST' }));
    expect(response.status).toBe(410);
    expect((await response.json()).code).toBe('OTP_FLOW_UPDATED');
  }
  expect(handler).not.toHaveBeenCalled();
  const response = await POST(new NextRequest('http://localhost/api/auth/email-otp/reset-password', { method: 'POST' }));
  expect(response.status).toBe(200);
  expect(handler).toHaveBeenCalledOnce();
});

test('signup duplicate guard applies on normalized sign-up paths and avoids a shared unknown IP bucket', async () => {
  authUserExistsByEmail.mockResolvedValueOnce(true);
  const { POST } = await import('@/app/api/auth/[...all]/route');
  const response = await POST(new NextRequest('http://localhost/api/auth/sign-up/ema%69l/', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'member@psu.ac.th' }),
  }));
  expect(response.status).toBe(409);
  expect(checkRateLimit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: 'signup-email:email:member@psu.ac.th' }));
  expect(handler).not.toHaveBeenCalled();
});

test('password-reset email route returns immediately and does not share an unknown IP bucket when headers are absent', async () => {
  authUserExistsByEmail.mockResolvedValueOnce(true);
  requestPasswordResetEmailOTP.mockImplementationOnce(() => new Promise(() => {}));
  const { POST } = await import('@/app/api/password-reset/email/route');
  const response = await POST(new NextRequest('http://localhost/api/password-reset/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'member@psu.ac.th' }),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ accepted: true });
  expect(checkRateLimit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: 'password-reset-email:email:member@psu.ac.th' }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(requestPasswordResetEmailOTP).toHaveBeenCalledOnce();
});
