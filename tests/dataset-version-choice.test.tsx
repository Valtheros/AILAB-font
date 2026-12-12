import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import DatasetPage from '@/app/dataset/page';
import { translate } from '@/lib/i18n';

vi.mock('@/components/MainLayout', () => ({ MainLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/language-provider', () => ({ useLanguage: () => ({ language: 'th', t: (key: string) => translate('th', key) }) }));

class MockUpload extends EventTarget {}
class MockRequest extends EventTarget {
  static request: MockRequest;
  upload = new MockUpload();
  status = 200;
  responseText = '';
  constructor() { super(); MockRequest.request = this; }
  open() {}
  send() {}
  abort() {}
}

beforeEach(() => {
  vi.stubGlobal('XMLHttpRequest', MockRequest);
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    if (input.endsWith('/api/datasets/import')) {
      return { ok: true, text: async () => JSON.stringify({ dataset_name: 'pictures-v2', tasks: [] }), body: init?.body };
    }
    return { ok: true, json: async () => ({ datasets: [{ id: 'old', name: 'pictures-v1', collectionId: 'collection-1', collectionName: 'pictures', version: 1, images: 1, classes: [], formats: [], tasks: [], createdAt: '', size: '1 KB' }] }) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('a refreshed page resumes the reserved import without a ZIP or upload token', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    datasets: [], pendingImports: [{ id: 'saved', name: 'pictures-v2', canCancel: false }],
  }));
  render(<DatasetPage />);
  const resume = await screen.findByRole('button', { name: 'นำเข้าต่อ' });
  expect(screen.queryByText('ยกเลิกการนำเข้า')).toBeNull();
  fireEvent.click(resume);
  await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/datasets/import'),
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ importId: 'saved' }) })));
});

test('discarding staged data requires confirmation', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    datasets: [], pendingImports: [{ id: 'saved', name: 'pictures-v2', canCancel: true }],
  }));
  render(<DatasetPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'ยกเลิกการนำเข้า' }));
  expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
  fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันการยกเลิก' }));
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/datasets/imports/saved'), { method: 'DELETE' });
});

test('a matching dataset is offered as a new version and submitted explicitly', async () => {
  render(<DatasetPage />);
  await screen.findByText('pictures · v1');
  fireEvent.click(screen.getByRole('button', {name:'อัปโหลดชุดข้อมูล'}));
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error('File input missing');
  fireEvent.change(input, { target: { files: [new File(['zip'], 'pictures.zip')] } });
  act(() => {
    MockRequest.request.responseText = JSON.stringify({ dataset_name: 'pictures', uploadToken: 'token', profile: {
      source_format: 'coco', canonical_task: 'detection', normalized_formats: [], image_count: 1, classes: [],
    } });
    MockRequest.request.dispatchEvent(new Event('load'));
    MockRequest.request.dispatchEvent(new Event('loadend'));
  });
  const choice = await screen.findByLabelText('บันทึกเป็น') as HTMLSelectElement;
  expect(choice.value).toBe('collection-1');
  fireEvent.click(screen.getByRole('button', { name: 'นำเข้าชุดข้อมูล' }));
  await waitFor(() => {
    const calls = vi.mocked(fetch).mock.calls;
    const request = calls.find(([url]) => String(url).endsWith('/api/datasets/import'));
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ uploadToken: 'token', collectionId: 'collection-1' });
  });
});

test('Clear discards the staged upload on backend without touching pendingImports, and is disabled while importing', async () => {
  let resolveImport!: (value: unknown) => void;
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (String(input).includes('/api/datasets/staged-uploads/')) {
      return Response.json({ ok: true, discarded: true });
    }
    if (String(input).endsWith('/api/datasets/import')) {
      return new Promise((resolve) => { resolveImport = resolve; });
    }
    return Response.json({
      datasets: [],
      pendingImports: [{ id: 'pending-1', name: 'unfinished-ds', canCancel: true }],
    });
  }));

  render(<DatasetPage />);
  expect(await screen.findByText('unfinished-ds')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name:'อัปโหลดชุดข้อมูล'}));
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['zip'], 'first.zip')] } });
  act(() => {
    MockRequest.request.responseText = JSON.stringify({
      dataset_name: 'first', uploadToken: 'tok-1',
      profile: { source_format: 'coco', canonical_task: 'detection', normalized_formats: [], image_count: 1, classes: [] },
    });
    MockRequest.request.dispatchEvent(new Event('load'));
    MockRequest.request.dispatchEvent(new Event('loadend'));
  });

  const clearButton = await screen.findByRole('button', { name: 'ล้าง' }) as HTMLButtonElement;
  fireEvent.click(clearButton);
  await waitFor(() => {
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/datasets/staged-uploads/tok-1'), expect.objectContaining({ method: 'DELETE' }));
  });
  expect(screen.getByText('unfinished-ds')).toBeTruthy();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/api/datasets/imports/pending-1'))).toBe(false);

  // Stage again, start import, verify Clear is disabled during in-flight import.
  fireEvent.change(input, { target: { files: [new File(['zip'], 'second.zip')] } });
  act(() => {
    MockRequest.request.responseText = JSON.stringify({
      dataset_name: 'second', uploadToken: 'tok-2',
      profile: { source_format: 'coco', canonical_task: 'detection', normalized_formats: [], image_count: 1, classes: [] },
    });
    MockRequest.request.dispatchEvent(new Event('load'));
    MockRequest.request.dispatchEvent(new Event('loadend'));
  });
  const importButton = await screen.findByRole('button', { name: 'นำเข้าชุดข้อมูล' });
  fireEvent.click(importButton);
  expect(((await screen.findByRole('button', { name: 'ล้าง' })) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => {
    resolveImport({ ok: true, text: async () => JSON.stringify({ dataset_name: 'second', tasks: [] }) });
  });
});

test('a failed clear keeps the preview and retries the same upload token', async () => {
  render(<DatasetPage />);
  await screen.findByText('pictures · v1');
  fireEvent.click(screen.getByRole('button', {name:'อัปโหลดชุดข้อมูล'}));
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['zip'], 'retry.zip')] } });
  act(() => {
    MockRequest.request.responseText = JSON.stringify({
      dataset_name: 'retry', uploadToken: 'tok-retry',
      profile: { source_format: 'coco', normalized_formats: [], image_count: 1, classes: [] },
    });
    MockRequest.request.dispatchEvent(new Event('load'));
    MockRequest.request.dispatchEvent(new Event('loadend'));
  });
  vi.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 503 }));
  fireEvent.click(await screen.findByRole('button', { name: 'ล้าง' }));
  expect(await screen.findByText('ล้างไฟล์ชั่วคราวไม่สำเร็จ กรุณาลองใหม่')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'ล้าง' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'ล้าง' })).toBeNull());
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/tok-retry'))).toHaveLength(2);
});

test('replacing a ZIP discards the previous staged upload token before inspecting the new ZIP', async () => {
  const order: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    if (String(input).includes('/api/datasets/staged-uploads/') && init?.method === 'DELETE') {
      order.push(`delete:${String(input).split('/').pop()}`);
      return Response.json({ ok: true, discarded: true });
    }
    return Response.json({ datasets: [] });
  }));
  const origOpen = MockRequest.prototype.open;
  MockRequest.prototype.open = function (...args: unknown[]) {
    order.push(`open:${String(args[1]).replace(/^\/api\/backend/, '')}`);
    return origOpen.apply(this, args as never);
  };

  try {
    render(<DatasetPage />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', {name:'อัปโหลดชุดข้อมูล'}));
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['zip'], 'a.zip')] } });
    act(() => {
      MockRequest.request.responseText = JSON.stringify({
        dataset_name: 'a', uploadToken: 'tok-a',
        profile: { source_format: 'coco', canonical_task: 'detection', normalized_formats: [], image_count: 1, classes: [] },
      });
      MockRequest.request.dispatchEvent(new Event('load'));
      MockRequest.request.dispatchEvent(new Event('loadend'));
    });
    await screen.findByRole('button', { name: 'นำเข้าชุดข้อมูล' });

    fireEvent.change(input, { target: { files: [new File(['zip'], 'b.zip')] } });
    await waitFor(() => expect(order).toEqual([
      'open:/api/datasets/inspect-upload',
      'delete:tok-a',
      'open:/api/datasets/inspect-upload',
    ]));
  } finally {
    MockRequest.prototype.open = origOpen;
  }
});
test("dataset selection blocks deletion of an active version", async () => {
  render(<DatasetPage />);
  await screen.findByText('pictures · v1');
  expect(screen.getByRole('link',{name:'เทรนด้วยชุดนี้'}).getAttribute('href')).toBe('/tasks/new?dataset=old');
  fireEvent.click(screen.getByRole('checkbox',{name:/เลือกทั้งหมด/}));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({activeCount:1,runCount:3}));
  fireEvent.click(screen.getByRole('button',{name:/ลบที่เลือก/}));
  expect(await screen.findByText(/มีงานกำลังใช้งานอยู่/)).toBeTruthy();
  expect(screen.getByRole('button',{name:'ยืนยันการลบ'}).hasAttribute('disabled')).toBe(true);
  expect(vi.mocked(fetch).mock.calls.some(([,init])=>init?.method==='DELETE')).toBe(false);
});
test("only filtered versions are deleted, after confirming all impacts", async () => {
  const datasets = ['a-one','a-two','other'].map(name=>({
    id:name,name,images:1,classes:[],tasks:[],formats:[],createdAt:'',size:'1 KB',
  }));
  vi.mocked(fetch).mockImplementation(async(input,init)=>{
    if (init?.method === 'DELETE') return Response.json({status:'success'});
    if (String(input).endsWith('/impact')) return Response.json({runCount:0,activeCount:0});
    return Response.json({datasets});
  });
  render(<DatasetPage />);
  await screen.findByText('a-one');
  fireEvent.change(screen.getByRole('searchbox'), {target:{value:'a-'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/เลือกทั้งหมด/}));
  fireEvent.click(screen.getByRole('button',{name:/ลบที่เลือก/}));
  const confirm=screen.getByRole('button',{name:'ยืนยันการลบ'});
  await waitFor(()=>expect(confirm.hasAttribute('disabled')).toBe(false));
  const removed=()=>vi.mocked(fetch).mock.calls.filter(([,init])=>init?.method==='DELETE').map(([url])=>String(url).split('/').pop());
  expect(removed()).toEqual([]);
  fireEvent.click(confirm);
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(removed()).toEqual(['a-one','a-two']);
});
