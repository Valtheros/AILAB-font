import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { EvaluationPanel } from '@/components/tasks/evaluation-panel';

const locale = vi.hoisted(() => ({ language: 'en' }));
vi.mock('@/components/language-provider', () => ({ useLanguage: () => ({ language: locale.language }) }));
vi.mock('@/lib/api', () => ({ apiBaseUrl: () => '' }));
vi.mock('@/components/tasks/execution-selector', () => ({ ExecutionSelector: () => <div>Device selection</div> }));

const fetchMock = vi.fn<typeof fetch>();
const response = (body: unknown) => new Response(JSON.stringify(body));
beforeEach(() => { locale.language = 'en'; fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('shows persisted evaluation metrics and an incorrect image without inventing a winner', async () => {
  const evaluation = { id: 'eval-1', status: 'completed', origin: 'automatic', datasetName: 'Roads', datasetVersion: 1,
    createdAt: '2026-01-01T00:00:00Z', report: { evaluated: 2, skipped: 0, sourceVerified: true,
      metrics: { accuracy: .5, classes: [{ name: 'curve', support: 2, precision: 1, recall: .5, f1: 2 / 3 }] } } };
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/evaluations')) return response({ evaluations: [evaluation] });
    if (url.endsWith('/datasets')) return response({ datasets: [] });
    if (url.includes('/images?')) return response({ total: 1, images: [{ ordinal: 0, filename: 'incorrect.png', outcome: 'incorrect' }] });
    if (url.endsWith('/images/0')) return response({ actual: 'curve', predicted: 'junction', confidence: .8 });
    return response(evaluation);
  });
  render(<EvaluationPanel runSlug="run" modelType="resnet" taskType="image_classification" />);
  expect((await screen.findAllByText('50.00%')).length).toBeGreaterThan(0);
  fireEvent.click(await screen.findByRole('button', { name: /incorrect.png/ }));
  expect(await screen.findByText('junction')).toBeTruthy();
  expect(screen.queryByText(/winner|overfit/i)).toBeNull();
});

test('clearly reports that the selected dataset has no test split', async () => {
  const evaluation = { id: 'eval-2', status: 'no_test', origin: 'automatic', datasetName: 'Roads',
    createdAt: '2026-01-01T00:00:00Z', report: { evaluated: 0, skipped: 0, metrics: null } };
  fetchMock.mockImplementation(async (input) => String(input).endsWith('/evaluations')
    ? response({ evaluations: [evaluation] }) : String(input).endsWith('/datasets') ? response({ datasets: [] }) : response(evaluation));
  render(<EvaluationPanel runSlug="run" modelType="resnet" taskType="image_classification" />);
  expect(await screen.findByText('This dataset version has no test split.')).toBeTruthy();
});

test('translates evaluation and image statuses in Thai', async () => {
  locale.language = 'th';
  const evaluation = { id: 'eval-3', status: 'completed', origin: 'automatic', datasetName: 'Roads',
    createdAt: '2026-01-01T00:00:00Z', report: { evaluated: 1, skipped: 0, metrics: { accuracy: 1 } } };
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/evaluations')) return response({ evaluations: [evaluation] });
    if (url.endsWith('/datasets')) return response({ datasets: [] });
    if (url.includes('/images?')) return response({ total: 1, images: [{ ordinal: 0, filename: 'wrong.png', outcome: 'incorrect' }] });
    return response(evaluation);
  });
  render(<EvaluationPanel runSlug="run" modelType="resnet" taskType="image_classification" />);
  expect(await screen.findByText('สถานะ: สำเร็จ')).toBeTruthy();
  expect(await screen.findByText('ทำนายผิด')).toBeTruthy();
});

test('notification opens its evaluation and never falls back to a newer one', async () => {
  const older = { id: 'old', jobId: 'job-old', status: 'no_test', datasetName: 'Old', createdAt: '2026-01-01T00:00:00Z' };
  const newer = { id: 'new', jobId: 'job-new', status: 'failed', datasetName: 'New', createdAt: '2026-01-02T00:00:00Z', error: 'Newer failed' };
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/evaluations')) return response({ evaluations: [newer, older] });
    if (url.endsWith('/datasets')) return response({ datasets: [] });
    return response(url.endsWith('/old') ? older : newer);
  });
  const view = render(<EvaluationPanel runSlug="run" modelType="resnet" taskType="image_classification" initialJobId="job-old" />);
  expect(await screen.findByText('This dataset version has no test split.')).toBeTruthy();
  expect(screen.queryByText('Newer failed')).toBeNull();
  view.unmount();
  render(<EvaluationPanel runSlug="run" modelType="resnet" taskType="image_classification" initialJobId="missing" />);
  expect(await screen.findByText('The evaluation in this notification is no longer available.')).toBeTruthy();
  expect(screen.queryByText('Newer failed')).toBeNull();
});

test('a successful retry clears an image loading error', async () => {
  const evaluation = { id: 'eval-1', status: 'completed', datasetName: 'Roads', createdAt: '2026-01-01T00:00:00Z' };
  let attempts = 0;
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/evaluations')) return response({ evaluations: [evaluation] });
    if (url.endsWith('/datasets')) return response({ datasets: [] });
    if (url.includes('/images?')) return ++attempts === 1 ? new Response('', { status: 500 }) : response({ total: 1, images: [{ ordinal: 0, filename: 'ok.png', outcome: 'correct' }] });
    return response(evaluation);
  });
  render(<EvaluationPanel runSlug="run" modelType="resnet" taskType="image_classification" />);
  expect(await screen.findByText('Could not load images.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('button', { name: /ok.png/ })).toBeTruthy();
  await waitFor(() => expect(screen.queryByText('Could not load images.')).toBeNull());
});

test('mask_rcnn shows Box vs Mask correctness, filters by mask_incorrect, and toggles Masks/Boxes in ImageReview', async () => {
  const evaluation = {
    id: 'eval-mask', status: 'completed', origin: 'automatic', datasetName: 'Cells', datasetVersion: 1,
    createdAt: '2026-01-01T00:00:00Z', report: {
      evaluated: 1, skipped: 0, sourceVerified: true,
      metrics: {
        boxes: { map: 0.9, map50: 1.0, classes: [{ name: 'cell', support: 1, ap50: 1.0 }] },
        masks: { map: 0.0, map50: 0.0, classes: [{ name: 'cell', support: 1, ap50: 0.0 }] },
      },
    },
  };
  const item = {
    ordinal: 0, filename: 'cell-1.png', outcome: 'incorrect', fp_count: 1, fn_count: 1,
    boxCounts: { tp: 1, fp: 0, fn: 0 }, maskCounts: { tp: 0, fp: 1, fn: 1 },
    boxOutcome: 'correct', maskOutcome: 'incorrect',
  };
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/evaluations')) return response({ evaluations: [evaluation] });
    if (url.endsWith('/datasets')) return response({ datasets: [] });
    if (url.includes('/images?')) return response({ total: 1, images: [item] });
    if (url.endsWith('/images/0')) {
      return response({
        ...item,
        width: 100, height: 100,
        actual: [{ bbox: [10, 10, 20, 20], category_id: 1 }],
        predictions: [{ bbox: [10, 10, 20, 20], category_id: 1, score: 0.9 }],
        actualMask: '/masks/actual', predictedMask: '/masks/predicted',
      });
    }
    return response(evaluation);
  });

  render(<EvaluationPanel runSlug="mask-run" modelType="mask_rcnn" taskType="segmentation" />);
  const row = await screen.findByRole('button', { name: /cell-1\.png/ });
  expect(row.textContent).toContain('Box OK (FP 0, FN 0)');
  expect(row.textContent).toContain('Mask Err (FP 1, FN 1)');

  fireEvent.click(row);
  expect(await screen.findByRole('group', { name: 'Image review mode' })).toBeTruthy();
  expect(screen.getByText('Ground truth (Mask)')).toBeTruthy();
  expect(screen.getByAltText('cell-1.png')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Masks' }));
  expect(screen.queryByAltText('cell-1.png')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Boxes' }));
  expect(screen.getByAltText('cell-1.png')).toBeTruthy();
  expect(screen.queryByText('Ground truth (Mask)')).toBeNull();
});

test('legacy mask_rcnn evaluations without maskCounts render gracefully with neutral notice', async () => {
  const evaluation = {
    id: 'eval-legacy', status: 'completed', origin: 'automatic', datasetName: 'Cells',
    createdAt: '2026-01-01T00:00:00Z', report: { evaluated: 1, skipped: 0, metrics: { boxes: { map50: 1 } } },
  };
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/evaluations')) return response({ evaluations: [evaluation] });
    if (url.endsWith('/datasets')) return response({ datasets: [] });
    if (url.includes('/images?')) return response({ total: 1, images: [{ ordinal: 0, filename: 'legacy.png', outcome: 'correct', fp_count: 0, fn_count: 0 }] });
    return response(evaluation);
  });
  render(<EvaluationPanel runSlug="mask-run" modelType="mask_rcnn" taskType="segmentation" />);
  expect(await screen.findByText(/recorded per-image correctness using bounding boxes only/i)).toBeTruthy();
  expect(screen.getByRole('button', { name: /legacy\.png/ }).textContent).toContain('Correct');
});
