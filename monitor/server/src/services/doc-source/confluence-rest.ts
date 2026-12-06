// Confluence REST DocSource: reads a page from the same site as the configured Confluence base.
// UNVERIFIED against the company Confluence: GET <origin>/wiki/rest/api/content/<id>?expand=body.storage
// as documented for Confluence Cloud.
import type { DocSource } from '../../ports/doc-source.ts';
import { ServiceError, type ServiceErrorCode } from '../../ports/errors.ts';

export interface ConfluenceRestConfig {
  base?: string;
  email?: string;
  token?: string;
}

interface ConfluencePageJson {
  title?: string;
  body?: { storage?: { value?: string } };
}

// Confluence storage HTML -> plain text: block tags become newlines, other tags are dropped, entities decoded.
function htmlToText(html: string): string {
  return String(html)
    .replace(/<br\s*\/?>|<\/(p|li|h[1-6])>|<h[1-6][^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const errorCode = (status: number): ServiceErrorCode =>
  status === 401 || status === 403 ? 'auth' : status === 404 ? 'not-found' : 'failed';

export function confluenceRestAdapter({ base, email, token }: ConfluenceRestConfig): DocSource {
  for (const [k, v] of Object.entries({ CONFLUENCE_BASE_URL: base, CONFLUENCE_EMAIL: email, CONFLUENCE_TOKEN: token })) {
    if (!v) throw new Error(`Thiếu biến môi trường ${k}`);
  }
  const root = String(base).replace(/\/$/, '');
  const origin = new URL(root).origin;
  const headers = { Authorization: 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64'), Accept: 'application/json' };

  return {
    kind: 'confluence-rest',
    // Pure: the same origin as the base, and a /wiki/ path. A link to another host is never fetched.
    canRead(url: string): boolean {
      try {
        const u = new URL(url);
        return u.origin === origin && u.pathname.includes('/wiki/');
      } catch {
        return false;
      }
    },
    async getPage(url: string): Promise<{ title: string | null; markdown: string }> {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        throw new ServiceError('confluence', 'not-found', 'URL trang không hợp lệ');
      }
      if (u.origin !== origin) throw new ServiceError('confluence', 'unsupported', 'Trang ngoài site Confluence — không đọc');
      const id = (/\/pages\/(\d+)/.exec(url) || /[?&]pageId=(\d+)/.exec(url) || [])[1];
      if (!id) throw new ServiceError('confluence', 'not-found', 'Không tìm thấy mã trang trong URL');
      try {
        const res = await fetch(`${origin}/wiki/rest/api/content/${id}?expand=body.storage`, { headers });
        if (!res.ok) throw new ServiceError('confluence', errorCode(res.status), `Confluence ${res.status} ${res.statusText}`);
        const j = (await res.json()) as ConfluencePageJson;
        return { title: j.title || null, markdown: htmlToText((j.body && j.body.storage && j.body.storage.value) || '') };
      } catch (e) {
        if (e instanceof ServiceError) throw e;
        throw new ServiceError('confluence', 'failed', (e as Error).message);
      }
    },
  };
}
