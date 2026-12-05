import { useEffect, useId, useState } from 'react';
import { BTN_GHOST } from '../../app/ui';
import { ZoomButton, ZoomDialog } from './Zoom';

// mermaid.render shares one DOM scratch area, so renders run one after another (a doc may hold many diagrams).
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

type State = { status: 'loading' } | { status: 'done'; svg: string } | { status: 'error'; message: string };

// Draws one ```mermaid block. mermaid is loaded only when this component mounts (the doc has such a block).
const MIN_SCALE = 0.5;
const MAX_SCALE = 4;
const SCALE_STEP = 0.25;

export function Mermaid({ code }: { code: string }) {
  const id = `wm-mmd-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [state, setState] = useState<State>({ status: 'loading' });
  const [zoomed, setZoomed] = useState(false);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    enqueue(async () => {
      const { default: mermaid } = await import('mermaid');
      const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
      // Full-size diagrams: the wrapper scrolls instead of shrinking the labels to the drawer width.
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: dark ? 'dark' : 'default',
        flowchart: { useMaxWidth: false },
        sequence: { useMaxWidth: false },
      });
      return mermaid.render(id, code);
    })
      .then(({ svg }) => {
        if (!cancelled) setState({ status: 'done', svg });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [code, id]);

  if (state.status === 'error') {
    return (
      <div role="alert" className="my-3 rounded-md border border-danger p-3 text-sm text-danger">
        <p>{`Sơ đồ lỗi: ${state.message}`}</p>
        <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs text-text">{code}</pre>
      </div>
    );
  }
  if (state.status === 'loading') {
    return <p className="my-3 text-sm text-muted">Đang vẽ sơ đồ…</p>;
  }
  const zoomBy = (delta: number) =>
    setScale((current) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round((current + delta) * 100) / 100)));

  return (
    // The top row is reserved for the ⤢ button so it never covers the diagram.
    <div className="relative my-3 pt-8">
      <ZoomButton kind="sơ đồ" onClick={() => setZoomed(true)} />
      {/* The SVG's loose labels read out of order, so the image gets one name and the source is the text alternative. */}
      {/* mermaid runs with securityLevel 'strict', so its SVG output is the only markup inserted here. */}
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: mermaid output under securityLevel 'strict' */}
      <div role="img" aria-label="Sơ đồ (mở ⤢ để phóng to)" className="overflow-auto" dangerouslySetInnerHTML={{ __html: state.svg }} />
      <details className="mt-1 text-xs text-muted">
        <summary>Mã sơ đồ</summary>
        <pre className="whitespace-pre-wrap">{code}</pre>
      </details>
      <ZoomDialog
        open={zoomed}
        onOpenChange={setZoomed}
        title="Sơ đồ"
        controls={
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => zoomBy(-SCALE_STEP)} className={BTN_GHOST}>
              −
            </button>
            <button type="button" onClick={() => zoomBy(SCALE_STEP)} className={BTN_GHOST}>
              +
            </button>
            <button type="button" onClick={() => setScale(1)} className={BTN_GHOST}>
              100%
            </button>
          </div>
        }
      >
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <div
            data-testid="zoom-content"
            style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}
            // biome-ignore lint/security/noDangerouslySetInnerHtml: the same mermaid output under securityLevel 'strict'
            dangerouslySetInnerHTML={{ __html: state.svg }}
          />
        </div>
      </ZoomDialog>
    </div>
  );
}
