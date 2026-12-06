import type { MermaidConfig } from 'mermaid';
import type { DiagramPlugin } from 'streamdown';

// mermaid.render shares one DOM scratch area, so renders run one after another (a doc may hold many diagrams).
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

// Our own plugin keeps the doc on our mermaid 12: @streamdown/mermaid pins mermaid 11 and would add a second copy.
export const mermaidPlugin: DiagramPlugin = {
  name: 'mermaid',
  type: 'diagram',
  language: 'mermaid',
  getMermaid(config) {
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    // Full-size diagrams: the wrapper scrolls instead of shrinking the labels to the drawer width.
    const settings: MermaidConfig = {
      startOnLoad: false,
      ...config,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'default',
      flowchart: { useMaxWidth: false },
      sequence: { useMaxWidth: false },
    };
    return {
      initialize(next) {
        Object.assign(settings, next, { securityLevel: 'strict' });
      },
      // The import is lazy so a doc without diagrams never loads mermaid.
      render: (id, source) =>
        enqueue(async () => {
          const { default: mermaid } = await import('mermaid');
          mermaid.initialize(settings);
          return mermaid.render(id, source);
        }),
    };
  },
};
