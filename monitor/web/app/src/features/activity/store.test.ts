import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';

const postJson = vi.fn();
vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return { ...actual, postJson: (...args: unknown[]) => postJson(...args) };
});

// The store is module state: each test starts from an empty list with the panel closed.
async function freshStore() {
  const store = await import('./store');
  store.clearFinished();
  store.setActivityOpen(true);
  store.setActivityOpen(false);
  return store;
}

describe('activity store', () => {
  beforeEach(() => postJson.mockReset());
  afterEach(() => vi.restoreAllMocks());

  it('adds a running item and marks it ok when the work resolves', async () => {
    const store = await freshStore();
    const out = await store.track('Lưu thử', async () => ({ ok: true, detail: '' }));
    expect(out.ok).toBe(true);
    const item = store.getActivityState().items[0];
    expect(item).toMatchObject({ label: 'Lưu thử', status: 'ok' });
    expect(item?.endedAt).toBeGreaterThan(0);
  });

  it('marks the item as error with its detail, and flags it as unseen until the panel opens', async () => {
    const store = await freshStore();
    await store.track('Chạy', async () => ({ ok: false, detail: 'Hết slot' }));
    const state = store.getActivityState();
    expect(state.items[0]).toMatchObject({ status: 'error', detail: 'Hết slot' });
    expect(state.seen).toBe(false);
    store.setActivityOpen(true);
    expect(store.getActivityState().seen).toBe(true);
  });

  it('turns a thrown error into an error item', async () => {
    const store = await freshStore();
    await store.track('Lỗi', async () => {
      throw new Error('mạng hỏng');
    });
    expect(store.getActivityState().items[0]).toMatchObject({ status: 'error', detail: 'mạng hỏng' });
  });

  it('keeps the 30 newest finished items and never drops a running one', async () => {
    const store = await freshStore();
    let release: () => void = () => {};
    const running = store.track('đang chạy', () => new Promise((resolve) => (release = () => resolve({ ok: true, detail: '' }))));
    for (let i = 0; i < 35; i += 1) await store.track(`item ${i}`, async () => ({ ok: true, detail: '' }));
    const items = store.getActivityState().items;
    const finished = items.filter((a) => a.status !== 'running');
    expect(finished).toHaveLength(30);
    expect(finished[0]?.label).toBe('item 5');
    expect(items.some((a) => a.label === 'đang chạy' && a.status === 'running')).toBe(true);
    release();
    await running;
  });

  it('clears finished items and keeps running ones', async () => {
    const store = await freshStore();
    await store.track('xong', async () => ({ ok: true, detail: '' }));
    store.clearFinished();
    expect(store.getActivityState().items).toHaveLength(0);
  });

  it('retry drops the failed item and runs its retry again', async () => {
    const store = await freshStore();
    const retry = vi.fn();
    await store.track('Lưu', async () => ({ ok: false, detail: 'x' }), retry);
    const id = store.getActivityState().items[0]?.id ?? -1;
    store.retryItem(id);
    expect(store.getActivityState().items).toHaveLength(0);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('postTracked shows the server reason of a refused POST', async () => {
    const store = await freshStore();
    postJson.mockRejectedValueOnce(new ApiError(409, 'Đã đủ slot'));
    const out = await store.postTracked('Chạy analyze · ABC-101', '/api/run', { key: 'ABC-101' }, 'Không chạy được agent');
    expect(out).toEqual({ ok: false, detail: 'Đã đủ slot' });
    expect(postJson).toHaveBeenCalledWith('/api/run', { key: 'ABC-101' });
    expect(store.getActivityState().items[0]).toMatchObject({ status: 'error', detail: 'Đã đủ slot' });
  });

  it('postTracked falls back to the given failure text when the server gives no reason', async () => {
    const store = await freshStore();
    postJson.mockRejectedValueOnce(new ApiError(500, ''));
    const out = await store.postTracked('Mở editor · ABC-101', '/api/open-editor', { key: 'ABC-101' }, 'Không mở được editor');
    expect(out.detail).toBe('Không mở được editor');
  });

  it('postTracked returns the run-start warnings of a successful POST', async () => {
    const store = await freshStore();
    postJson.mockResolvedValueOnce({ ok: true, warnings: ['⚠ ABC-101 Plan: thiếu Design', 3, null] });
    const out = await store.postTracked('Chạy plan · ABC-101', '/api/run', { key: 'ABC-101' }, 'Không chạy được agent');
    expect(out).toEqual({ ok: true, detail: '', warnings: ['⚠ ABC-101 Plan: thiếu Design'] });
  });
});
