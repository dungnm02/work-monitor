// @ts-check
// Setup check for a new machine or a profile switch: reports what is missing. Read only.
// Usage: npm run doctor[:home|:company]  (or node monitor/doctor.js with the env already loaded)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

/** @typedef {{ name: string, level: 'ok' | 'warn' | 'fail', detail: string, fix: string }} Check */
/** @typedef {{ name?: string, getSprint: () => Promise<{ sprint?: { name: string } | null, issues?: unknown[] }> }} JiraAdapterLike */
/** @typedef {{ repo: string, base: string, skillsDir: string, harness: string, reviewHarness: string }} RunnerConfig */
/**
 * Everything the checks read from the outside world; tests replace these.
 * @typedef {object} Deps
 * @property {string} nodeVersion
 * @property {(p: string) => boolean} exists
 * @property {(p: string) => string} readFile
 * @property {(cmd: string, env?: Record<string, string>) => { ok: boolean, out: string }} run
 * @property {(env: NodeJS.ProcessEnv) => JiraAdapterLike} adapterFromEnv
 * @property {string} homedir
 * @property {(env: NodeJS.ProcessEnv) => Record<string, import('./lib/harness-decl.js').HarnessDecl>} readDecls
 * @property {() => string} webBuild
 */

/** @type {Record<Check['level'], string>} */
const ICON = { ok: '✅', warn: '⚠️', fail: '❌' };
const JIRA_TIMEOUT_MS = 15000;
// Checks that load TypeScript modules need the type-stripping flag, which npm run doctor sets.
const NEEDS_TS_RUN = 'chạy qua npm run doctor';
const { HARNESSES, harnessNames, getHarness } = require('./lib/harnesses');
const { declPath, readDeclarations, declSummary } = require('./lib/harness-decl');
const { webBuildStatus, webBuildInputs } = require('./lib/web-build');
const { renameError } = require('./lib/config-renames');

/** @returns {Deps} */
function defaultDeps() {
  return {
    nodeVersion: process.version,
    exists: (p) => fs.existsSync(p),
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    run: (cmd, env) => {
      const r = spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: 15000, windowsHide: true, env: { ...process.env, ...env } });
      return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
    },
    adapterFromEnv: (env) => require('./server/src/jira/index.ts').adapterFromEnv(env),
    homedir: os.homedir(),
    readDecls: (env) => readDeclarations(declPath(env)),
    webBuild: () => webBuildStatus(webBuildInputs(), fs),
  };
}

/**
 * @param {Deps} deps
 * @returns {Check}
 */
function nodeCheck(deps) {
  const v = deps.nodeVersion;
  const m = /^v?(\d+)\.(\d+)/.exec(v || '');
  if (!m || Number(m[1]) < 22 || (Number(m[1]) === 22 && Number(m[2]) < 12)) {
    return { name: 'Node', level: 'fail', detail: `${v} (cần 22.12+)`, fix: 'Cài Node 22.12+' };
  }
  return { name: 'Node', level: 'ok', detail: v, fix: '' };
}

// npm dependencies (npm ci) must be installed before the web build and the workspace tests work.
/**
 * @param {Deps} deps
 * @returns {Check}
 */
function depsCheck(deps) {
  const dir = path.join(__dirname, '..', 'node_modules');
  return deps.exists(dir)
    ? { name: 'Dependencies', level: 'ok', detail: 'node_modules', fix: '' }
    : { name: 'Dependencies', level: 'warn', detail: 'chưa có node_modules', fix: 'Chạy npm ci rồi npm run build ở thư mục gốc repo' };
}

// The new board's build (monitor/web/dist): missing → fail; older than its sources → warn (the board still runs).
/**
 * @param {Deps} deps
 * @returns {Check}
 */
function webBuildCheck(deps) {
  const status = deps.webBuild();
  if (status === 'ok') return { name: 'Web build', level: 'ok', detail: 'dist', fix: '' };
  if (status === 'missing') return { name: 'Web build', level: 'fail', detail: 'chưa build', fix: 'Chạy npm run build ở thư mục gốc repo' };
  if (status === 'stale') return { name: 'Web build', level: 'warn', detail: 'cũ hơn mã nguồn', fix: 'Chạy npm run build ở thư mục gốc repo' };
  return { name: 'Web build', level: 'warn', detail: 'chưa có node_modules', fix: 'Chạy npm ci rồi npm run build ở thư mục gốc repo' };
}

// Jira: build the adapter, then ask it for the active sprint (bounded by a timeout).
/**
 * @param {NodeJS.ProcessEnv} env
 * @param {Deps} deps
 * @returns {Promise<Check>}
 */
async function jiraCheck(env, deps) {
  if (!process.features.typescript) return { name: 'Jira', level: 'warn', detail: NEEDS_TS_RUN, fix: '' };
  const name = env.TRACKER || 'mock';
  /** @type {JiraAdapterLike} */
  let adapter;
  try {
    adapter = deps.adapterFromEnv(env);
  } catch (e) {
    return { name: 'Jira', level: 'fail', detail: /** @type {Error} */ (e).message, fix: 'Điền biến còn thiếu vào monitor/.env (xem monitor/.env.example)' };
  }
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`không phản hồi sau ${JIRA_TIMEOUT_MS / 1000} giây`)), JIRA_TIMEOUT_MS);
  });
  try {
    const { sprint, issues } = await Promise.race([adapter.getSprint(), timeout]);
    const detail = `${name}: sprint "${sprint ? sprint.name : '—'}", ${(issues || []).length} issue`;
    // A board with no active sprint still loads, so warn instead of fail.
    if (!sprint) return { name: 'Jira', level: 'warn', detail, fix: 'Board chưa có sprint active — bắt đầu sprint trong Jira' };
    if ((adapter.name || name) === 'mock') return { name: 'Jira', level: 'warn', detail, fix: 'Đang dùng dữ liệu giả' };
    return { name: 'Jira', level: 'ok', detail, fix: '' };
  } catch (e) {
    const message = /** @type {Error} */ (e).message;
    // Agent adapter: no sprint file until the first sync — a warning, not a failure.
    if (adapter.name === 'agent') return { name: 'Jira', level: 'warn', detail: message, fix: 'Mở board và bấm "Tải lại sprint"' };
    if (adapter.name === 'script') return { name: 'Jira', level: 'fail', detail: message, fix: 'Kiểm tra JIRA_SCRIPT_SPRINT trong monitor/.env và chạy thử lệnh đó (xem docs/08-jira-scripts.md)' };
    return { name: 'Jira', level: 'fail', detail: message, fix: 'Kiểm tra JIRA_BASE_URL, JIRA_EMAIL, JIRA_TOKEN, JIRA_BOARD_ID trong monitor/.env' };
  } finally {
    clearTimeout(timer);
  }
}

// One harness CLI: a supported name that answers `<h> --version`.
/**
 * @param {string} name
 * @param {string} h
 * @param {Deps} deps
 * @returns {Check}
 */
function harnessCheck(name, h, deps) {
  const names = harnessNames();
  if (!names.includes(h)) return { name, level: 'fail', detail: `chỉ hỗ trợ ${names.join(' | ')}`, fix: `Đặt harness thành ${names.join(' hoặc ')} (RUNNER_HARNESS, RUNNER_REVIEW_HARNESS hoặc TRACKER_AGENT_HARNESS)` };
  const r = deps.run(`${getHarness(h).bin} --version`);
  return r.ok
    ? { name, level: 'ok', detail: (r.out.split('\n')[0] || '').trim(), fix: '' }
    : { name, level: 'fail', detail: `\`${getHarness(h).bin} --version\` lỗi`, fix: `Cài ${h} CLI và đăng nhập` };
}

// Runner: repo, skills, harness CLIs and editor. Only the warn line when RUNNER_REPO is unset.
/**
 * @param {NodeJS.ProcessEnv} env
 * @param {Deps} deps
 * @returns {Check[]}
 */
function runnerChecks(env, deps) {
  if (!env.RUNNER_REPO) {
    return [{ name: 'Runner', level: 'warn', detail: 'tắt (không có RUNNER_REPO)', fix: 'Đặt RUNNER_REPO trong monitor/.env nếu muốn chạy agent từ board' }];
  }
  if (!process.features.typescript) return [{ name: 'Runner', level: 'warn', detail: NEEDS_TS_RUN, fix: '' }];
  const cfg = /** @type {RunnerConfig} */ (require('./server/src/runner/index.ts').runnerConfigFromEnv(env));
  /** @type {Check[]} */
  const checks = [];
  if (!deps.exists(cfg.repo)) {
    checks.push({ name: 'Runner', level: 'fail', detail: `không thấy thư mục ${cfg.repo}`, fix: 'Sửa RUNNER_REPO trong monitor/.env' });
  } else if (!deps.run(`git -C "${cfg.repo}" rev-parse --verify "${cfg.base}"`).ok) {
    checks.push({ name: 'Runner', level: 'fail', detail: `nhánh "${cfg.base}" không có trong repo`, fix: 'Đặt RUNNER_BASE_BRANCH trong monitor/.env' });
  } else {
    checks.push({ name: 'Runner', level: 'ok', detail: cfg.repo, fix: '' });
    // Peer review fetches origin: a credential prompt has no terminal here, so it must fail instead of hanging.
    const remoteOk = deps.run(`git -C "${cfg.repo}" ls-remote --heads origin`, { GIT_TERMINAL_PROMPT: '0' }).ok;
    checks.push(remoteOk
      ? { name: 'Git remote', level: 'ok', detail: 'origin đọc được', fix: '' }
      : { name: 'Git remote', level: 'warn', detail: 'git không đọc được origin mà không hỏi mật khẩu — nút Review (peer review) sẽ lỗi', fix: 'Chạy `gh auth setup-git`, rồi thử `GIT_TERMINAL_PROMPT=0 git fetch origin`' });
  }

  const skill = path.join(cfg.skillsDir, 'plan-writer', 'SKILL.md');
  checks.push(deps.exists(skill)
    ? { name: 'Skills', level: 'ok', detail: cfg.skillsDir, fix: '' }
    : { name: 'Skills', level: 'fail', detail: `không thấy skill trong ${cfg.skillsDir}`, fix: 'Đặt RUNNER_SKILLS_DIR trỏ tới .agents/skills của repo này' });

  for (const h of [...new Set([cfg.harness, cfg.reviewHarness])]) checks.push(harnessCheck(`Harness ${h}`, h, deps));

  const editorCfg = require('./server/src/config.ts').editorConfigFromEnv(env);
  const editor = editorCfg.kind === 'command' ? String(editorCfg.command || 'code').trim().split(/\s+/)[0] ?? '' : editorCfg.kind === 'nvim' ? 'nvim' : 'code';
  checks.push(deps.run(`${editor} --version`).ok
    ? { name: 'Editor', level: 'ok', detail: editor, fix: '' }
    : { name: 'Editor', level: 'warn', detail: `\`${editor}\` không chạy được`, fix: 'Đặt EDITOR_COMMAND / EDITOR_TERMINAL trong monitor/.env (nút 📝 Editor)' });
  return checks;
}

// Harnesses the current config can run: the runner's, the review one and the Jira sync one.
/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {string[]}
 */
function inUseHarnesses(env) {
  return /** @type {string[]} */ ([
    env.RUNNER_HARNESS || 'claude',
    env.RUNNER_REVIEW_HARNESS,
    env.TRACKER === 'agent' ? env.TRACKER_AGENT_HARNESS : null,
  ].filter(Boolean));
}

// Harness whose adapter cannot scope permissions (scoped false): warn, and show the setup agent's declaration if there is one.
/**
 * @param {NodeJS.ProcessEnv} env
 * @param {Deps} deps
 * @returns {Check[]}
 */
function permissionChecks(env, deps) {
  const decls = deps.readDecls(env);
  const names = harnessNames();
  return [...new Set(inUseHarnesses(env).filter((x) => names.includes(x)))]
    .filter((n) => HARNESSES[n]?.permissions?.scoped === false)
    .map((n) => {
      const d = decls[n];
      return { name: `Quyền ${n}`, level: 'warn', detail: d ? declSummary(d) : 'chưa khai báo — board không giới hạn được quyền của harness này', fix: d ? '' : 'Khai báo theo monitor/AGENT-SETUP.md (bước 5b)' };
    });
}

// Hooks: claude is always checked (a hand-typed claude session on any machine); every harness in use is checked too.
// A harness without an adapter hook gets a warn: the board only sees its runner runs.
/**
 * @param {NodeJS.ProcessEnv} env
 * @param {Deps} deps
 * @returns {Check[]}
 */
function hookChecks(env, deps) {
  const inUse = inUseHarnesses(env);
  const names = harnessNames();
  /** @type {Check[]} */
  const checks = [];
  for (const n of new Set([...inUse, 'claude'].filter((x) => names.includes(x)))) {
    const hook = HARNESSES[n]?.hook;
    if (!hook) {
      checks.push({ name: `Hook ${n}`, level: 'warn', detail: 'chưa có hook — board chỉ thấy lần chạy từ runner, không thấy phiên gõ tay', fix: '' });
      continue;
    }
    const file = hook.file(env, deps.homedir);
    let text = '';
    try { text = deps.readFile(file); } catch { /* no settings file */ }
    const installed = text.includes('harness-hook.js') || (hook.legacyMarks || []).some((m) => text.includes(m));
    checks.push(installed
      ? { name: `Hook ${n}`, level: 'ok', detail: file, fix: '' }
      : { name: `Hook ${n}`, level: 'warn', detail: `chưa thấy hook trong ${file}`, fix: `node monitor/install-hooks.js ${n}${n === 'codex' ? ', rồi duyệt bằng /hooks trong codex' : ''}` });
  }
  return checks;
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {Check[]}
 */
function statusChecks(env) {
  if (env.TRACKER !== 'rest' && env.TRACKER !== 'agent') return [];
  // Same defaults as server/src/config.ts; shown here so a mistyped name is easy to spot.
  return [{
    name: 'Trạng thái đích',
    level: 'ok',
    detail: `done: ${env.JIRA_DONE_STATUSES || 'Done'} · in progress: ${env.JIRA_PROGRESS_STATUSES || 'In Progress'}`,
    fix: '',
  }];
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {Partial<Deps>} [deps]
 * @returns {Promise<Check[]>}
 */
async function runChecks(env, deps) {
  const d = { ...defaultDeps(), ...deps };
  const checks = [nodeCheck(d), depsCheck(d), webBuildCheck(d)];
  checks.push({ name: 'Profile', level: 'ok', detail: env.WORK_MONITOR_PROFILE || 'không có (chỉ monitor/.env)', fix: '' });
  const renamed = renameError(env);
  checks.push(renamed
    ? { name: 'Cấu hình', level: 'fail', detail: renamed, fix: 'Đổi tên biến trong monitor/.env và monitor/profiles/*.env' }
    : { name: 'Cấu hình', level: 'ok', detail: 'tên biến hiện hành', fix: '' });
  // Every other check would read the same old names: stop here instead of crashing or reporting the same error twice.
  if (renamed) return checks;
  checks.push(...statusChecks(env));
  checks.push(await jiraCheck(env, d));
  checks.push(...runnerChecks(env, d));
  // The sync run (agent adapter) uses its own harness, which may differ from the runner's.
  if (env.TRACKER === 'agent' && env.TRACKER_AGENT_HARNESS) {
    const h = env.TRACKER_AGENT_HARNESS;
    checks.push(harnessCheck(`Harness đồng bộ ${h}`, h, d));
  }
  checks.push(...hookChecks(env, d));
  checks.push(...permissionChecks(env, d));
  return checks;
}

module.exports = { runChecks };

if (require.main === module) {
  (async () => {
    const checks = await runChecks(process.env, defaultDeps());
    for (const c of checks) {
      console.log(`${ICON[c.level]} ${c.name} — ${c.detail}`);
      if (c.fix && c.level !== 'ok') console.log(`   → ${c.fix}`);
    }
    /** @param {string} lvl */
    const count = (lvl) => checks.filter((c) => c.level === lvl).length;
    console.log(`\nTổng: ${count('ok')} ok, ${count('warn')} cảnh báo, ${count('fail')} lỗi`);
    if (count('fail')) process.exitCode = 1;
  })();
}
