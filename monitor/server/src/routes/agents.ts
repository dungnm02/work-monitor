// Agent settings (harness, model, enabled) and the skill editor, which edits SKILL.md of each listed agent.
import fs from 'node:fs';
import path from 'node:path';
import { listAgents, saveAgent } from '../agents/agents.ts';
import { applyEdits, parseSkill } from '../agents/skill-form.ts';
import { ACTIONS } from '../runner/actions.ts';
import type { RunnerConfig } from '../runner/index.ts';
import { AgentBody, SkillBody } from '../../../shared/src/api.ts';
import { getRoute, messageOf, postRoute, send, type Route } from '../http/router.ts';

const SKILL_NAME_RE = /^[a-z0-9-]+$/;

// Skill editor: only a listed agent folder name reaches the disk, so the URL cannot pick another path.
function skillFile(cfg: RunnerConfig, name: string, harnesses: string[]): string | null {
  if (!SKILL_NAME_RE.test(name) || !listAgents(cfg.skillsDir, ACTIONS, cfg.agentsFile, cfg, harnesses).some((a) => a.name === name)) return null;
  return path.join(cfg.skillsDir, name, 'SKILL.md');
}

export const agentRoutes: Route[] = [
  getRoute('/api/skill', (ctx) => {
    const { res, url } = ctx;
    const agent = ctx.monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const name = url.searchParams.get('name') || '';
    const file = skillFile(agent.config, name, agent.agents.names());
    if (!file) return send(res, 404, { ok: false, reason: `Không có agent ${name}` });
    const { eol, frontmatter, ...skill } = parseSkill(fs.readFileSync(file, 'utf8'));
    return send(res, 200, { ok: true, name, ...skill });
  }),
  postRoute('/api/agents', AgentBody, ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    if (!listAgents(agent.config.skillsDir, ACTIONS, agent.config.agentsFile, agent.config, agent.agents.names()).some((a) => a.name === body.name)) return send(res, 404, { ok: false, reason: `Không có agent ${body.name}` });
    saveAgent(agent.config.agentsFile, body.name, { harness: body.harness, model: body.model, agent: body.agent, enabled: body.enabled }, agent.agents.names());
    monitor.broadcast(true);
    return send(res, 200, { ok: true });
  }),
  postRoute('/api/skill', SkillBody, ({ res, monitor }, body) => {
    const agent = monitor.agentRunner();
    if (!agent) return send(res, 400, { ok: false, reason: 'Runner chưa bật' });
    const file = skillFile(agent.config, body.name, agent.agents.names());
    if (!file) return send(res, 404, { ok: false, reason: `Không có agent ${body.name}` });
    let text: string;
    try {
      text = applyEdits(fs.readFileSync(file, 'utf8'), body);
    } catch (e) {
      return send(res, e instanceof Error && 'code' in e && e.code === 409 ? 409 : 400, { ok: false, reason: messageOf(e) });
    }
    // tmp + rename: a half-written SKILL.md would reach the next agent run.
    fs.writeFileSync(file + '.tmp', text);
    fs.renameSync(file + '.tmp', file);
    monitor.broadcast(true);
    return send(res, 200, { ok: true, version: parseSkill(text).version });
  }),
];
