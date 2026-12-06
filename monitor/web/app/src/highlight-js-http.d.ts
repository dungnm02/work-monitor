// highlight.js ships no types for a language subpath; only the HTTP grammar is imported directly.
declare module 'highlight.js/lib/languages/http' {
  import type { LanguageFn } from 'highlight.js';

  const http: LanguageFn;
  export default http;
}
