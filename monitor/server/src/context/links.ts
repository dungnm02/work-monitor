// Every http(s) URL in a Jira text (wiki string or ADF JSON), deduped, in order of appearance.
// `\` is excluded so an escaped newline (`\n`) in the ADF JSON ends the URL. Pure: no network, no I/O.
export function httpUrls(text: unknown): string[] {
  if (!text) return [];
  const raw = typeof text === 'string' ? text : JSON.stringify(text);
  const found = (raw.match(/https?:\/\/[^\s"'<>|\]\[()\\]+/gi) || []).map((u) => u.replace(/[.,;:!?]+$/, ''));
  return [...new Set(found)];
}
