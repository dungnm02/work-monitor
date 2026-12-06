// Static pages: the new board (/, /assets/*), the old board (/legacy), the vendored third-party files, and the old bookmarks.
import fs from 'node:fs';
import path from 'node:path';
import { mdToHtml } from '../board/markdown.ts';
import { shouldPrompt, stepEnded } from '../board/time.ts';
import { MONITOR_DIR } from '../config.ts';
import { getRoute, send, type Ctx, type Route } from './router.ts';

// The old board (one HTML file), served at /legacy until it is removed.
const LEGACY_INDEX = path.join(MONITOR_DIR, 'legacy', 'index.html');
const WEB_TYPES: Record<string, string> = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.map': 'application/json; charset=utf-8' };
// Vendored third-party files (no CDN: the page holds the POST token). Fixed list, so no path from the URL reaches the disk.
const VENDOR: Record<string, string> = { '/vendor/diff2html.min.js': 'text/javascript; charset=utf-8', '/vendor/diff2html.min.css': 'text/css; charset=utf-8' };

// /: the new board (dist/index.html, token injected). /assets/<file>: its hashed files only, under webDist/assets.
// The resolved path must stay inside that folder (no ../, %2e%2e, absolute paths).
function serveWeb(ctx: Ctx, rel: string): void {
  const { res, config, token } = ctx;
  const plain = 'text/plain; charset=utf-8';
  if (!fs.existsSync(path.join(config.webDist, 'index.html'))) return send(res, 503, 'Bản mới chưa được build — chạy: npm run build', plain);
  if (rel === '') {
    const html = fs.readFileSync(path.join(config.webDist, 'index.html'), 'utf8').replaceAll('__WM_TOKEN__', token);
    return send(res, 200, html, 'text/html; charset=utf-8');
  }
  let file: string;
  try { file = path.resolve(config.webDist, decodeURIComponent(rel)); } catch { return send(res, 404, 'Không có file này', plain); }
  let isFile = false;
  try { isFile = file.startsWith(path.join(config.webDist, 'assets') + path.sep) && fs.statSync(file).isFile(); } catch { isFile = false; }
  if (!isFile) return send(res, 404, 'Không có file này', plain);
  // Vite names every file under assets/ by its content hash, so a new build never reuses a URL.
  res.writeHead(200, { 'Content-Type': WEB_TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable' });
  res.end(fs.readFileSync(file));
}

function redirect(ctx: Ctx, location: string): void {
  ctx.res.writeHead(301, { Location: location, 'Cache-Control': 'no-store' });
  ctx.res.end();
}

export const staticRoutes: Route[] = [
  getRoute('/', (ctx) => serveWeb(ctx, '')),
  getRoute((p) => p.startsWith('/assets/'), (ctx) => serveWeb(ctx, ctx.url.pathname.slice(1))),
  getRoute('/legacy/', (ctx) => redirect(ctx, '/legacy')),
  getRoute('/legacy', (ctx) => {
    // shortcut: source injection needs self-contained functions; add a /lib route if more code must be shared
    const html = fs.readFileSync(LEGACY_INDEX, 'utf8').replace('__WM_TOKEN__', ctx.token).replace('/*__WM_PROMPT__*/', () => `${stepEnded}\n${shouldPrompt}\n${mdToHtml}`);
    return send(ctx.res, 200, html, 'text/html; charset=utf-8');
  }),
  // Old bookmarks of the new board (/next, /next/, /next/<anything>) go to /.
  getRoute((p) => p === '/next' || p.startsWith('/next/'), (ctx) => redirect(ctx, '/')),
  ...Object.entries(VENDOR).map(([urlPath, type]) => getRoute(urlPath, (ctx) => {
    send(ctx.res, 200, fs.readFileSync(path.join(MONITOR_DIR, 'web', urlPath), 'utf8'), type);
  })),
];
