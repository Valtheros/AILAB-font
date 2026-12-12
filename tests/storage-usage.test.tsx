import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { StorageUsage } from '@/components/storage-usage';
import { StorageAdmin } from '@/app/admin/storage/storage-admin';

const state = vi.hoisted(() => ({ user: 'alice', language: 'en' }));
vi.mock('@/components/language-provider', () => ({ useLanguage: () => ({ language: state.language }) }));
vi.mock('@/lib/auth-client', () => ({ authClient: { useSession: () => ({ data: { user: { id: state.user } } }) } }));
vi.mock('@/lib/api', () => ({ apiBaseUrl: () => '' }));
const fetchMock = vi.fn<typeof fetch>();
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const usage = { usedBytes: 20 * 1024 ** 3, limitBytes: 20 * 1024 ** 3, reservedBytes: 0,
  warning: 'full', breakdown: {}, reconciledAt: null };
beforeEach(() => { state.user = 'alice'; state.language = 'en'; fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test('storage meter, full warning and refresh use server usage', async () => {
  fetchMock.mockResolvedValue(response(usage));
  render(<StorageUsage />);
  expect(await screen.findByRole('meter')).toBeTruthy();
  expect(screen.getByText(/Reading, downloading and deleting remain available/)).toBeTruthy();
  fetchMock.mockResolvedValue(response({ ...usage, usedBytes: 1, warning: null }));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh storage' }));
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  expect(fetchMock).toHaveBeenLastCalledWith('/api/storage?refresh=true', expect.objectContaining({ cache: 'no-store' }));
});

test('reload shows live usage then follows the pending breakdown without requesting another scan', async () => {
  vi.useFakeTimers();
  const live = { ...usage, usedBytes: 3 * 1024 ** 2, warning: null };
  fetchMock.mockResolvedValueOnce(response({ ...live, refreshPending: true }))
    .mockResolvedValueOnce(response({ ...live, refreshPending: false, breakdown: { datasets: 2 * 1024 ** 2 },
      reconciledAt: '2026-12-12T09:00:00Z' }));
  await act(async () => { render(<StorageUsage />); });
  expect(screen.getByText('3 MiB')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toMatch(/Updating storage/);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.getByText('2 MiB')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(4000));
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/storage', '/api/storage']);
});

test('a late initial response cannot restore pre-delete numbers after a manual refresh', async () => {
  let finish!: (value: Response) => void;
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(response({ ...usage, usedBytes: 8192, warning: null, refreshPending: true }));
  state.language = 'th';
  render(<StorageUsage />);
  fireEvent.click(screen.getByRole('button', { name: 'รีเฟรชพื้นที่' }));
  await screen.findByText('8 KiB');
  await act(async () => { finish(response(usage)); });
  expect(screen.getByRole('meter').getAttribute('aria-valuenow')).toBe('8192');
  expect(screen.getByRole('status').textContent).toContain('กำลังอัปเดต');
});

test('changing accounts cannot retain old storage figures', async () => {
  fetchMock.mockResolvedValueOnce(response(usage));
  const view = render(<StorageUsage />);
  await screen.findByRole('meter');
  fetchMock.mockImplementation(() => new Promise(() => {}));
  state.user = 'bob';
  view.rerender(<StorageUsage />);
  expect(screen.queryByRole('meter')).toBeNull();
});

test.each([['en', 'Storage information is unavailable'], ['th', '\u0e42\u0e2b\u0e25\u0e14\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e1e\u0e37\u0e49\u0e19\u0e17\u0e35\u0e48\u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08']])('empty proxy errors show a useful %s message instead of a JSON parser exception', async (language, message) => {
  state.language = language;
  fetchMock.mockResolvedValue(new Response('', { status: 502 }));
  render(<StorageUsage />);
  expect((await screen.findByRole('alert')).textContent).toBe(message);
  expect(screen.queryByRole('meter')).toBeNull();
});

test('storage errors are translated and the admin form submits GiB, not bytes', async () => {
  state.language = 'th';
  fetchMock.mockResolvedValueOnce(response({ code: 'STORAGE_UNAVAILABLE' }, 503));
  const view = render(<StorageUsage />);
  expect((await screen.findByRole('alert')).textContent).not.toContain('STORAGE_UNAVAILABLE');
  view.unmount();
  state.language = 'en';
  fetchMock.mockResolvedValueOnce(response({ total: 1, users: [{ id: 'alice', email: 'alice@example.invalid', state: 'ready', ...usage }] }));
  render(<StorageAdmin />);
  const input = await screen.findByRole('spinbutton', { name: 'Quota (GiB)' });
  fireEvent.change(input, { target: { value: '30' } });
  fetchMock.mockResolvedValueOnce(response({ ...usage, limitBytes: 30 * 1024 ** 3 }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/storage/admin/alice', expect.objectContaining({ method: 'PUT', body: '{"limitGiB":30}' })));
});
