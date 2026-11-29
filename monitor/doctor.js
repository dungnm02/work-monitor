// Setup check for a new machine or a profile switch: reports what is missing. Read only.
// Usage: npm run doctor[:home|:company]  (or node monitor/doctor.js with the env already loaded)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ICON = { ok: '✅', warn: '⚠️', fail: '❌' };
const JIRA_TIMEOUT_MS = 15000;
const HARNESSES = ['claude', 'gemini'];

function defaultDeps() {
  return {
    nodeVersion: process.version,
    exists: (p) => fs.existsSync(p),
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    run: (cmd) => {
      const r = spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: 15000, windowsHide: true });
      return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}` };
    },
    adapterFromEnv: require('./lib/jira').adapterFromEnv,
    homedir: os.homedir(),
  };
}

function nodeCheck(deps) {
  const v = deps.nodeVersion;
  const m = /^v?(\d+)\.(\d+)/.exec(v || '');
  if (!m || Number(m[1]) < 22 || (Number(m[1]) === 22 && Number(m[2]) < 9)) {
    return { name: 'Node', level: 'fail', detail: `${v} (cần 22.9+)`, fix: 'Cài Node 22.9+ (cần --env-file-if-exists)' };
  }
  return { name: 'Node', level: 'ok', detail: v, fix: '' };
}

// Jira: build the adapter, then ask it for the active sprint (bounded by a timeout).
async function jiraCheck(env, deps) {
  const name = env.JIRA_ADAPTER || 'mock';
  let adapter;
  try {
    adapter = deps.adapterFromEnv(env);
  } catch (e) {
    return { name: 'Jira', level: 'fail', detail: e.message, fix: 'Điền biến còn thiếu vào monitor/.env (xem monitor/.env.example)' };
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
    // Agent adapter: no sprint file until the first sync — a warning, not a failure.
    if (adapter.name === 'agent') return { name: 'Jira', level: 'warn', detail: e.message, fix: 'Mở board và bấm "Tải lại sprint"' };
    return { name: 'Jira', level: 'fail', detail: e.message, fix: 'Kiểm tra JIRA_BASE_URL, JIRA_EMAIL, JIRA_TOKEN, JIRA_BOARD_ID trong monitor/.env' };
  } finally {
    clearTimeout(timer);
  }
}

// One harness CLI: a supported name that answers `<h> --version`.
function harnessCheck(name, h, deps) {
  if (!HARNESSES.includes(h)) return { name, level: 'fail', detail: 'chỉ hỗ trợ claude | gemini', fix: 'Đặt harness thành claude hoặc gemini (RUNNER_HARNESS, RUNNER_REVIEW_HARNESS hoặc JIRA_SYNC_HARNESS)' };
  const r = deps.run(`${h} --version`);
  return r.ok
    ? { name, level: 'ok', detail: (r.out.split('\n')[0] || '').trim(), fix: '' }
    : { name, level: 'fail', detail: `\`${h} --version\` lỗi`, fix: `Cài ${h} CLI và đăng nhập` };
}

// Runner: repo, skills, harness CLIs and editor. Only the warn line when RUNNER_REPO is unset.
function runnerChecks(env, deps) {
  if (!env.RUNNER_REPO) {
    return [{ name: 'Runner', level: 'warn', detail: 'tắt (không có RUNNER_REPO)', fix: 'Đặt RUNNER_REPO trong monitor/.env nếu muốn chạy agent từ board' }];
  }
  const cfg = require('./lib/runner').runnerConfigFromEnv(env);
  const checks = [];
  if (!deps.exists(cfg.repo)) {
    checks.push({ name: 'Runner', level: 'fail', detail: `không thấy thư mục ${cfg.repo}`, fix: 'Sửa RUNNER_REPO trong monitor/.env' });
  } else if (!deps.run(`git -C "${cfg.repo}" rev-parse --verify "${cfg.base}"`).ok) {
    checks.push({ name: 'Runner', level: 'fail', detail: `nhánh "${cfg.base}" không có trong repo`, fix: 'Đặt RUNNER_BASE_BRANCH trong monitor/.env' });
  } else {
    checks.push({ name: 'Runner', level: 'ok', detail: cfg.repo, fix: '' });
  }

  const skill = path.join(cfg.skillsDir, 'plan-writer', 'SKILL.md');
  checks.push(deps.exists(skill)
    ? { name: 'Skills', level: 'ok', detail: cfg.skillsDir, fix: '' }
    : { name: 'Skills', level: 'fail', detail: `không thấy skill trong ${cfg.skillsDir}`, fix: 'Đặt RUNNER_SKILLS_DIR trỏ tới .agents/skills của repo này' });

  for (const h of [...new Set([cfg.harness, cfg.reviewHarness])]) checks.push(harnessCheck(`Harness ${h}`, h, deps));

  const editor = String(cfg.editor || 'code').trim().split(/\s+/)[0];
  checks.push(deps.run(`${editor} --version`).ok
    ? { name: 'Editor', level: 'ok', detail: editor, fix: '' }
    : { name: 'Editor', level: 'warn', detail: `\`${editor}\` không chạy được`, fix: 'Đặt RUNNER_EDITOR trong monitor/.env (nút 📝 Editor)' });
  return checks;
}

// Hooks: Claude Code hook in the settings file; the Gemini hook is not supported yet.
function hookChecks(env, deps) {
  const settings = env.CLAUDE_SETTINGS || path.join(deps.homedir, '.claude', 'settings.json');
  let installed = false;
  try { installed = deps.readFile(settings).includes('claude-hook.js'); } catch { /* no settings file */ }
  const checks = [installed
    ? { name: 'Hook Claude', level: 'ok', detail: settings, fix: '' }
    : { name: 'Hook Claude', level: 'warn', detail: `chưa thấy hook trong ${settings}`, fix: 'node monitor/install-hooks.js' }];
  if (env.RUNNER_HARNESS === 'gemini') {
    checks.push({ name: 'Hook Gemini', level: 'warn', detail: 'chưa hỗ trợ — board chỉ thấy lần chạy từ runner, không thấy phiên gemini gõ tay', fix: '' });
  }
  return checks;
}

async function runChecks(env, deps) {
  const d = { ...defaultDeps(), ...deps };
  const checks = [nodeCheck(d)];
  checks.push({ name: 'Profile', level: 'ok', detail: env.WORK_MONITOR_PROFILE || 'không có (chỉ monitor/.env)', fix: '' });
  checks.push(await jiraCheck(env, d));
  checks.push(...runnerChecks(env, d));
  // The sync run (agent adapter) uses its own harness, which may differ from the runner's.
  if (env.JIRA_ADAPTER === 'agent') {
    const h = env.JIRA_SYNC_HARNESS || env.RUNNER_HARNESS || 'claude';
    checks.push(harnessCheck(`Harness đồng bộ ${h}`, h, d));
  }
  checks.push(...hookChecks(env, d));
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
    const count = (lvl) => checks.filter((c) => c.level === lvl).length;
    console.log(`\nTổng: ${count('ok')} ok, ${count('warn')} cảnh báo, ${count('fail')} lỗi`);
    if (count('fail')) process.exitCode = 1;
  })();
}
