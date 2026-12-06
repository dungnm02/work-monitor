// Per-agent settings (harness / model / enabled) for the runner, kept per machine in a JSON file.
import fs from 'node:fs';
import path from 'node:path';

import { harnessNames } from '../../../lib/harnesses/index.js';

export const HARNESSES: string[] = harnessNames();
export const MODEL_RE = /^[A-Za-z0-9._:#\[\]\/-]{1,80}$/; // # = OpenCode variant (provider/model#high)
const AGENT_RE = /^[A-Za-z0-9._-]{1,64}$/; // harness's own agent/profile name (OpenCode --agent)
const SKILL_RE = /^[a-z0-9-]+$/;

// One entry of the agents file, as hand-edited JSON: every value is checked before use.
type AgentEntry = Record<string, unknown>;

export interface AgentSettings {
  harness: string;
  model: string | null;
  agent: string | null;
  enabled: boolean;
}

export interface AgentAction {
  skill: string;
  review?: boolean;
}

export interface AgentRow extends AgentSettings {
  name: string;
  description: string;
  actions: string[];
  review: boolean;
  defaultHarness: string;
}

const asEntry = (v: unknown): AgentEntry => (v && typeof v === 'object' ? v as AgentEntry : {});

export function readAgents(file: string): AgentEntry {
  try {
    const o: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return o && typeof o === 'object' && !Array.isArray(o) ? o as AgentEntry : {};
  } catch {
    return {};
  }
}

// Invalid values in a hand-edited file fall back to the defaults instead of reaching the CLI.
export function settingsOf(agents: AgentEntry, skill: string, defaultHarness: string): AgentSettings {
  const e = asEntry(agents[skill]);
  return {
    harness: typeof e.harness === 'string' && HARNESSES.includes(e.harness) ? e.harness : defaultHarness,
    model: typeof e.model === 'string' && MODEL_RE.test(e.model) ? e.model : null,
    agent: typeof e.agent === 'string' && AGENT_RE.test(e.agent) ? e.agent : null,
    enabled: e.enabled !== false,
  };
}

export function agentSettings(file: string, skill: string, defaultHarness: string): AgentSettings {
  return settingsOf(readAgents(file), skill, defaultHarness);
}

export function saveAgent(file: string, skill: string, { harness, model, agent, enabled }: { harness?: unknown; model?: unknown; agent?: unknown; enabled?: unknown }): void {
  if (!SKILL_RE.test(skill || '')) throw new Error(`Tên agent không hợp lệ: ${skill}`);
  const h = harness == null ? '' : String(harness).trim();
  if (h !== '' && !HARNESSES.includes(h)) throw new Error(`Harness không hỗ trợ: ${h}`);
  const m = model == null ? '' : String(model).trim();
  if (m !== '' && !MODEL_RE.test(m)) throw new Error(`Model không hợp lệ: ${m} (chỉ chữ, số, . : # [ ] / -, tối đa 80 ký tự)`);
  const a = agent == null ? '' : String(agent).trim();
  if (a !== '' && !AGENT_RE.test(a)) throw new Error(`Agent không hợp lệ: ${a} (chỉ chữ, số, . _ -, tối đa 64 ký tự)`);
  if (typeof enabled !== 'boolean') throw new Error('Trạng thái bật/tắt phải là true hoặc false');

  const all = readAgents(file);
  const entry: AgentEntry = { ...asEntry(all[skill]) };
  delete entry.harness;
  delete entry.model;
  delete entry.agent;
  delete entry.enabled;
  if (h) entry.harness = h;
  if (m) entry.model = m;
  if (a) entry.agent = a;
  if (!enabled) entry.enabled = false; // only the off switch is stored: true is the default
  if (Object.keys(entry).length) all[skill] = entry;
  else delete all[skill];

  fs.mkdirSync(path.dirname(file), { recursive: true });
  // tmp + rename: the runner reads this file on every board refresh.
  fs.writeFileSync(file + '.tmp', JSON.stringify(all, null, 2) + '\n');
  fs.renameSync(file + '.tmp', file);
}

// One row per skill folder (has SKILL.md) — the board's ⚙ Agents dialog.
export function listAgents(skillsDir: string, actions: Record<string, AgentAction>, file: string, config: { harness: string; reviewHarness: string }): AgentRow[] {
  let names: string[];
  try {
    names = fs.readdirSync(skillsDir).filter((n) => fs.existsSync(path.join(skillsDir, n, 'SKILL.md'))).sort();
  } catch {
    return [];
  }
  const agents = readAgents(file);
  return names.map((name) => {
    const text = fs.readFileSync(path.join(skillsDir, name, 'SKILL.md'), 'utf8');
    const desc = /^description:\s*(.*)$/m.exec(text);
    let description = (desc?.[1] ?? '').trim();
    if (description.startsWith('"')) try { description = JSON.parse(description) as string; } catch { /* keep the raw value */ }
    const acts = Object.keys(actions).filter((id) => actions[id]?.skill === name);
    const review = acts.some((id) => actions[id]?.review);
    const defaultHarness = review ? config.reviewHarness : config.harness;
    return { name, description, actions: acts, review, ...settingsOf(agents, name, defaultHarness), defaultHarness };
  });
}
