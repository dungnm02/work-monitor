import { useEffect, useId, useState } from 'react';

// mermaid.render shares one DOM scratch area, so renders run one after another (a doc may hold many diagrams).
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

type State = { status: 'loading' } | { status: 'done'; svg: string } | { status: 'error'; message: string };

// Draws one ```mermaid block. mermaid is loaded only when this component mounts (the doc has such a block).
export function Mermaid({ code }: { code: string }) {
  const id = `wm-mmd-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    enqueue(async () => {
      const { default: mermaid } = await import('mermaid');
      const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default' });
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
  // mermaid runs with securityLevel 'strict', so its SVG output is the only markup inserted here.
  // biome-ignore lint/security/noDangerouslySetInnerHtml: mermaid output under securityLevel 'strict'
  return <div className="my-3 overflow-auto" dangerouslySetInnerHTML={{ __html: state.svg }} />;
}
