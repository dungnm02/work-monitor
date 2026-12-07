import { getText } from '../../api/client';

// The based-on line (docs/09) is for the runner; raw HTML would show it as text.
const BASED_ON_LINE = /^<!--\s*based-on:[^\n]*-->\r?\n/;

// The doc text query. The dialog and the prefetch in app/dialog.tsx share it, so the dialog mounts with the text
// already cached. `rev` is an older version (docs/09 §3).
// The outline is parsed here, while the request is in flight: parsed on the dialog's first render it cost ~200 ms
// of the cold open at CPU x6. sections.ts loads with a dynamic import so app/dialog.tsx does not pull in marked.
export function docQuery(key: string, file: string, rev: string | null = null) {
  return {
    queryKey: ['doc', key, file, rev],
    queryFn: async ({ signal }: { signal?: AbortSignal }) => {
      const url = `/api/doc?key=${encodeURIComponent(key)}&file=${encodeURIComponent(file)}${rev ? `&rev=${encodeURIComponent(rev)}` : ''}`;
      const body = (await getText(url, signal)).replace(BASED_ON_LINE, '');
      const { outline } = await import('./sections');
      outline(body);
      return body;
    },
  };
}
