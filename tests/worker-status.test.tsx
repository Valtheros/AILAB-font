import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ExecutionSelector } from '@/components/tasks/execution-selector';
import { mergeMetrics, TaskRun } from '@/components/tasks/task-run';
import { defaultConfig, type TrainingTask } from '@/lib/trainingConfig';
import { dictionary } from '@/lib/i18n';

const availability = vi.hoisted(() => ({ current: {
  status: 'ready' as 'ready' | 'error', cpuAvailable: false, coordinatorAvailable: false,
  devices: [{ uuid: 'gpu-1', name: 'GPU', status: 'offline', totalMb: 12000, freeMb: 11000, utilization: 0, temperature: 30, draining: false }],
} }));
vi.mock('@/components/language-provider', () => ({ useLanguage: () => ({ language: 'th', t: (key: string) => dictionary.th[key] ?? key }) }));
vi.mock('@/lib/use-compute-availability', () => ({ useComputeAvailability: () => availability.current }));
vi.mock('@/lib/api', () => ({ apiBaseUrl: () => '', artifactDownloadUrl: () => '' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/tasks/model-test-dialog', () => ({ ModelTestDialog: () => null }));
vi.mock('@/components/tasks/evaluation-panel', () => ({ EvaluationPanel: () => <div>Evaluation panel</div> }));
vi.mock('@/components/workspace/metrics-charts', () => ({ MetricsCharts: () => null, formatMetricValue: () => '-' }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('device selector shows an offline status without changing the selected value', () => {
  const change = vi.fn();
  render(<ExecutionSelector value={{ mode: 'auto' }} onChange={change} />);
  expect(screen.getByRole('status').textContent).toContain('ยังไม่พร้อม');
  expect(change).not.toHaveBeenCalled();
});

test('queued task shows a clear explanation when the worker is offline', () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ logs: '' }))));
  const task: TrainingTask = { ...defaultConfig, id: 'task-1', displayName: 'Queued task', status: 'queued', jobId: null,
    computeJob: { id: 'job-1', kind: 'train', status: 'queued', requestedExecution: { mode: 'auto' } } };
  render(<TaskRun task={task} onRefresh={vi.fn(async () => {})} />);
  expect(screen.getByText(/งานยังอยู่ในคิวจนกว่าเครื่องจะพร้อม/)).toBeTruthy();
});

test('completed run keeps evaluation without API or app publishing controls', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ logs: '', metrics: [] }))));
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const task: TrainingTask = { ...defaultConfig, id: 'task-1', displayName: 'Run', status: 'completed',
    runSlug: 'run-1', jobId: null };
  const view = render(<TaskRun task={task} onRefresh={vi.fn(async () => {})} />);
  view.rerender(<TaskRun task={{ ...task }} onRefresh={vi.fn(async () => {})} />);
  await waitFor(() => expect(screen.getAllByText('Evaluation panel')).toHaveLength(1));
  expect(screen.queryByText('Model API panel')).toBeNull();
  expect(screen.queryByText('สร้าง Model App')).toBeNull();
  expect(screen.queryByText('ใช้งานผ่าน API')).toBeNull();
  expect(consoleError.mock.calls.some(([message]) => String(message).includes('same key'))).toBe(false);
  consoleError.mockRestore();
});

test('mergeMetrics never blanks or regresses epochs across SSE and REST races', () => {
  const twoEpochs = [{ epoch: 1, 'train/loss': 0.8 }, { epoch: 2, 'train/loss': 0.5 }];
  const threeEpochs = [...twoEpochs, { epoch: 3, 'train/loss': 0.3 }];
  expect(mergeMetrics(twoEpochs, [])).toBe(twoEpochs);
  expect(mergeMetrics(threeEpochs, twoEpochs)).toBe(threeEpochs);
  expect(mergeMetrics(twoEpochs, threeEpochs)).toBe(threeEpochs);
  const enrichedSameEpoch = [...twoEpochs.slice(0, 1), { epoch: 2, 'train/loss': 0.5, 'val/f1': 0.9 }];
  expect(mergeMetrics(twoEpochs, enrichedSameEpoch)).toBe(enrichedSameEpoch);
});

test('TaskRun preserves streamed metrics when SSE snapshot sends empty metrics and skips polling terminal computeJob', async () => {
  const listeners = new Map<string, Array<(event: Event) => void>>();
  class MockEventSource {
    addEventListener(type: string, cb: (event: Event) => void) {
      const list = listeners.get(type) ?? [];
      list.push(cb);
      listeners.set(type, list);
    }
    close() {}
  }
  vi.stubGlobal('EventSource', MockEventSource);
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/compute/jobs/')) {
      return new Response(JSON.stringify({ id: 'cjob-1', kind: 'train', status: 'running', requestedExecution: { mode: 'auto' } }));
    }
    if (url.includes('/api/metrics/')) {
      return new Response(JSON.stringify({ metrics: [{ epoch: 1, 'train/loss': 0.9 }, { epoch: 2, 'train/loss': 0.6 }] }));
    }
    return new Response(JSON.stringify({ logs: 'epoch 1\n' }));
  });
  vi.stubGlobal('fetch', fetchMock);

  const task: TrainingTask = {
    ...defaultConfig, id: 'task-run-1', displayName: 'Active run', status: 'running',
    runSlug: 'active-slug', jobId: 'job-run-1', epochs: 10,
    computeJob: { id: 'cjob-1', kind: 'train', status: 'running', requestedExecution: { mode: 'auto' } },
  };
  render(<TaskRun task={task} onRefresh={vi.fn(async () => {})} />);
  await waitFor(() => expect(screen.getByText('2/10')).toBeTruthy());

  // Empty SSE snapshot must not clear existing 2 epochs.
  act(() => {
    for (const cb of listeners.get('snapshot') ?? []) {
      cb(new MessageEvent('snapshot', { data: JSON.stringify({ status: 'running', logs: '', metrics: [] }) }));
    }
  });
  expect(screen.getByText('2/10')).toBeTruthy();

  // SSE pushing epoch 4 advances progress; malformed SSE payload is safely ignored.
  act(() => {
    for (const cb of listeners.get('metrics') ?? []) {
      cb(new MessageEvent('metrics', { data: JSON.stringify({ metrics: [{ epoch: 4, 'train/loss': 0.2 }] }) }));
      cb(new MessageEvent('metrics', { data: '{malformed-json' }));
    }
  });
  expect(screen.getByText('4/10')).toBeTruthy();

  // Terminal computeJob skips initial /api/compute/jobs poll.
  cleanup();
  fetchMock.mockClear();
  const completedTask: TrainingTask = {
    ...task, status: 'completed',
    computeJob: { id: 'cjob-2', kind: 'train', status: 'completed', requestedExecution: { mode: 'auto' } },
  };
  render(<TaskRun task={completedTask} onRefresh={vi.fn(async () => {})} />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/compute/jobs/'))).toBe(false);
});
