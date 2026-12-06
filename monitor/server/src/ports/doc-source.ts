// Documentation source port (Confluence). Adapters: confluence-rest, doc-script, none (docs/11 4.2).
export interface DocSource {
  readonly kind: 'confluence-rest' | 'script' | 'none';
  // Same origin and a /wiki/ path, for example. Pure, no network.
  canRead(url: string): boolean;
  getPage(url: string): Promise<{ title: string | null; markdown: string }>;
}
