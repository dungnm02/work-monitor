// Agent Jira adapter: the company Jira is reachable only through a browser skill, so an agent writes the sprint file
// (sprint.json) and this adapter reads it. Worklogs go to an outbox that the next sync run submits.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { harnessCommand } = require('./runner');
const { HARNESSES } = require('./harnesses');
const { childEnv } = require('./harnesses/shared');
const { DATE_RE } = require('../server/src/board/time.ts');

const SYNC_TIMEOUT_MS = 10 * 60 * 1000;

// Sprint file issues are written by an agent: keep only what the board can read, and drop the rest.
// A field that is absent stays absent; a present field of the wrong type becomes null.
const DATE_FIELDS = ['due', 'start'];
const NUM_FIELDS = ['oe', 'remaining', 'logged', 'loggedTotal'];
function normaliseIssues(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((i) => i && typeof i === 'object' && !Array.isArray(i) && typeof i.key === 'string')
    .map((i) => {
      const o = { ...i };
      for (const f of DATE_FIELDS) if (f in o && !(typeof o[f] === 'string' && DATE_RE.test(o[f]))) o[f] = null;
      for (const f of NUM_FIELDS) if (f in o && !(typeof o[f] === 'number' && Number.isFinite(o[f]))) o[f] = null;
      return o;
    });
}

const SPRINT_SHAPE = `{
  "sprint": { "name": "Sprint 12", "start": "2026-11-30T00:00:00Z", "end": "2026-12-11T23:59:59Z" },
  "issues": [
    { "key": "ABC-101", "summary": "title", "subtask": false, "statusCategory": "new | indeterminate | done",
      "parentKey": null, "url": "https://jira.example/browse/ABC-101", "description": "plain text, keep every URL",
      "oe": 28800, "remaining": 10800, "logged": 21600, "loggedTotal": 21600, "due": "2026-12-03", "start": "2026-11-30" }
  ]
}
Times are seconds (original estimate, remaining estimate, time spent, time spent incl. sub-tasks). Dates are YYYY-MM-DD.
statusCategory: "new" = to do, "indeterminate" = in progress / review, "done" = done. Use null for anything you cannot read.`;

// Atlassian MCP tools the mcp sync run may call headless. executeWrite is the generic write gateway (needed for
// addOrEditJiraIssueWorklog); executeDestructive is deliberately left out.
const MCP_TOOLS = [
  'mcp__atlassian__getAccessibleAtlassianResources',
  'mcp__atlassian__discover',
  'mcp__atlassian__executeRead',
  'mcp__atlassian__executeWrite',
  'mcp__atlassian__searchJiraIssuesUsingJql',
  'mcp__atlassian__transitionJiraIssue',
  'mcp__atlassian__editJiraIssue',
];

// mcp: null = the company skill path (unchanged); { site, boardId, startField } = the Atlassian MCP path.
function buildSyncPrompt({ file, outbox, done, skill, skillDir, mcp }) {
  const { site, boardId, startField } = mcp || {};
  const reach = mcp
    ? [`Reach Jira only through the Atlassian MCP tools (mcp__atlassian__*). Use "${site}" as cloudId in every call. Do not use a browser, curl or any other way to reach Jira.`]
    : [
      `Use the company Jira skill${skill ? ` (named "${skill}")` : ''} — it reads Jira through a browser. Do not use any other way to reach Jira.`,
      ...(skillDir ? [`The skill's instructions are in ${path.join(skillDir, 'SKILL.md')}: read that file first and follow it; its scripts are in ${skillDir}.`] : []),
    ];
  const worklog = mcp
    ? `  - A line without "type" is a worklog: call executeWrite with name "addOrEditJiraIssueWorklog" and inputs { issueIdOrKey: <"key">, timeSpent: "<minutes>m", started: <"started">, comment: <"comment"> } (omit comment when empty). Jira then reduces the remaining estimate by itself. If "remainingMinutes" is not null, afterwards set the remaining estimate with editJiraIssue, fields { "timetracking": { "remainingEstimate": "<remainingMinutes>m" } }.`
    : `  - A line without "type" is a worklog: log work on the Jira issue whose key is the "key" field — time spent = "minutes" minutes, started = "started", work description = "comment"; if "remainingMinutes" is not null, set the remaining estimate to that many minutes, otherwise let Jira reduce it automatically. If the skill cannot log work, the result is ok:false with error "skill cannot log work".`;
  const transition = mcp
    ? `  - A line with "type":"transition" is a status change: call executeRead with name "listJiraIssueTransitions" for the "key", pick the first transition whose target status is in the Jira status category given by "to" ("indeterminate" = In Progress, "done" = Done), then call transitionJiraIssue with its transitionId. If there is no such transition, the result is ok:false with error "no transition to <to>".`
    : `  - A line with "type":"transition" is a status change: move the Jira issue whose key is the "key" field to a status in the Jira category given by "to": "indeterminate" = In Progress, "done" = Done. Use the company Jira skill to find the transition. If the skill cannot do it, the result is ok:false with error "skill cannot transition issue".`;
  const sprint = mcp
    ? `Step 2 — sprint. Call executeRead with name "listJiraBoardSprints" and inputs { boardId: ${boardId}, state: "active" } for the sprint name, start and end. Then call searchJiraIssuesUsingJql with jql "sprint = <sprint id> AND assignee = currentUser()", view "full", fields ["summary","status","issuetype","parent","description","timeoriginalestimate","timeestimate","timespent","aggregatetimespent","duedate","${startField}"], and page with nextPageToken until isLast. Sub-tasks are included. "start" comes from ${startField}; "url" is https://${site}/browse/<key>. If there is no active sprint, write {"sprint": null, "issues": []}. Overwrite ${file} with JSON in exactly this shape:`
    : `Step 2 — sprint. Find the active sprint and every issue in it assigned to me (sub-tasks included). Overwrite ${file} with JSON in exactly this shape:`;
  return [
    'You are running headless: no human can answer questions during this run.',
    ...reach,
    `Step 1 — pending outbox lines. Read ${outbox} (JSON lines; it may not exist). For every line whose "id" has no line in ${done}, do the one thing the line asks for:`,
    worklog,
    transition,
    `  After each line, append one JSON line to ${done}: {"id":"<id>","ok":true} or {"id":"<id>","ok":false,"error":"<short reason>"}. Never apply the same id twice.`,
    sprint,
    SPRINT_SHAPE,
    `Write nothing else into that file. If you cannot read Jira, leave the file unchanged and explain why on stdout.`,
  ].join('\n');
}

// Lines that do not parse (a half-written append) are skipped, not fatal.
function readJsonLines(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o && typeof o === 'object') out.push(o);
    } catch { /* skip */ }
  }
  return out;
}

function agentAdapter({ file, harness, skill, skillDir, tools = [], commandFor, platform, onDone = () => {}, mcp = null }) {
  const dir = path.dirname(file);
  const outbox = path.join(dir, 'worklog-outbox.jsonl');
  const done = path.join(dir, 'worklog-done.jsonl');
  const logFile = path.join(dir, 'sync.log');
  let syncing = false;
  let lastSync = null;
  let syncError = null;

  const appendOutbox = (line) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(outbox, JSON.stringify(line) + '\n');
  };
  // Worklogs and status changes alike: both wait in the outbox until a sync writes their done line.
  const unfinished = () => {
    const finished = new Set(readJsonLines(done).map((d) => d.id));
    return readJsonLines(outbox).filter((o) => !finished.has(o.id));
  };
  const pending = () => unfinished().length;
  // issue key -> `to` of its unfinished transition lines (the newest line wins). Used to skip a duplicate queue.
  const pendingTransitions = () => new Map(unfinished().filter((o) => o.type === 'transition').map((o) => [o.key, o.to]));

  return {
    name: 'agent',
    async getSprint() {
      if (!fs.existsSync(file)) throw new Error('Chưa đồng bộ — bấm "Tải lại sprint" để agent lấy sprint từ Jira');
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || !Array.isArray(data.issues)) throw new Error('File sprint sai định dạng: ' + file);
      return { sprint: data.sprint || null, issues: normaliseIssues(data.issues) };
    },
    async logWork(key, { minutes, started, comment, remainingMinutes }) {
      appendOutbox({ id: crypto.randomUUID(), key, minutes, started, comment: comment || '', remainingMinutes: remainingMinutes ?? null, at: new Date().toISOString() });
    },
    // Queued like a worklog; the next sync run applies it (buildSyncPrompt Step 1). Lines with "type" are not worklogs.
    async transition(key, to) {
      appendOutbox({ id: crypto.randomUUID(), type: 'transition', key, to, at: new Date().toISOString() });
    },
    pending,
    pendingTransitions,
    syncState: () => ({ syncing, lastSync, syncError, pending: pending() }),
    // Returns false when a sync is already running; otherwise starts one and returns true at once.
    sync() {
      if (syncing) return false;
      fs.mkdirSync(dir, { recursive: true });
      const cmd = (commandFor || harnessCommand)(harness, { sync: true, tools: mcp ? [...MCP_TOOLS, ...tools] : tools, dirs: skillDir && !mcp ? [skillDir] : [] }, platform || process.platform);
      // A synchronous spawn throw (bad command) leaves nothing marked as running.
      const child = spawn(cmd.cmd, cmd.args, { cwd: dir, env: childEnv(cmd.env), windowsVerbatimArguments: !!cmd.verbatim, windowsHide: true });
      syncing = true;
      const mtime = () => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
      const before = mtime();
      const log = fs.createWriteStream(logFile, { flags: 'w' });
      let timedOut = false;
      let finished = false;
      // Harnesses that print JSON events keep the agent text in sync.log, like the runner's log.
      const adapter = HARNESSES[harness];
      const logLine = adapter && adapter.logLine;
      let lineBuf = '';
      const flushStdout = () => {
        if (logLine && lineBuf) {
          const text = logLine(lineBuf);
          if (text != null && text !== '') log.write(text + '\n');
        }
        lineBuf = '';
      };
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, SYNC_TIMEOUT_MS);
      const finish = (code, error) => {
        if (finished) return; // 'error' and 'close' can both fire
        finished = true;
        clearTimeout(timer);
        syncing = false;
        lastSync = new Date().toISOString();
        if (timedOut) syncError = 'Quá 10 phút, đã dừng';
        else if (error) syncError = error;
        else if (code !== 0) syncError = `Agent lỗi (exit ${code}) — xem ${logFile}`;
        // Exit 0 without touching the file = the agent could not read Jira (it explains why in the log).
        else syncError = mtime() === before ? `Agent không cập nhật file sprint — xem ${logFile}` : null;
        flushStdout();
        log.end();
        onDone();
      };
      child.stdout.on('data', (chunk) => {
        if (finished) return;
        if (!logLine) return log.write(chunk);
        lineBuf += chunk;
        const lines = lineBuf.split('\n');
        lineBuf = lines.pop();
        for (const line of lines) {
          const text = logLine(line);
          if (text != null && text !== '') log.write(text + '\n');
        }
      });
      child.stdout.on('end', flushStdout);
      child.stderr.pipe(log, { end: false });
      child.stdin.on('error', () => {}); // agent may exit before reading the prompt
      child.stdin.end(buildSyncPrompt({ file, outbox, done, skill, skillDir, mcp }));
      child.on('error', (e) => finish(-1, e.message));
      child.on('close', (code) => finish(code));
      return true;
    },
  };
}

module.exports = { agentAdapter, SPRINT_SHAPE, buildSyncPrompt, normaliseIssues, MCP_TOOLS };
