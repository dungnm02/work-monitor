// Mock Jira adapter: the sprint from mock/sprint.json, worklogs and transitions kept in memory only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AdapterContext, JiraAdapter, SprintData, TransitionTarget, WorklogInput } from './index.ts';

const MOCK_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'mock');

export function mockAdapter(file = path.join(MOCK_DIR, 'sprint.json'), contextFile = path.join(MOCK_DIR, 'context.json')): JiraAdapter {
  const logs = new Map<string, { sec: number; remainingSec: number | null }[]>(); // key -> [{ sec, remainingSec }]; in memory only, sprint.json is never written
  const moves = new Map<string, TransitionTarget>(); // key -> statusCategory set by transition(); in memory only, applied on the next getSprint
  return {
    name: 'mock',
    agentAccess: () => ({ via: 'context-files' }),
    async getSprint(): Promise<SprintData> {
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as SprintData;
      for (const it of data.issues || []) {
        for (const { sec, remainingSec } of logs.get(it.key) || []) {
          it.logged = (it.logged ?? 0) + sec;
          // adjustEstimate=new sets it; auto subtracts, floors at 0, keeps null
          it.remaining = remainingSec != null ? remainingSec : it.remaining == null ? null : Math.max(0, it.remaining - sec);
        }
        const moved = moves.get(it.key);
        if (moved) it.statusCategory = moved;
      }
      return data;
    },
    async logWork(key: string, { minutes, remainingMinutes }: WorklogInput) {
      if (!logs.has(key)) logs.set(key, []);
      logs.get(key)?.push({ sec: minutes * 60, remainingSec: remainingMinutes == null ? null : remainingMinutes * 60 });
    },
    async transition(key: string, to: TransitionTarget) {
      moves.set(key, to);
    },
    // Fixed sample per key (mock/context.json); any other key has no context.
    async getContext(key: string): Promise<AdapterContext> {
      const all = JSON.parse(fs.readFileSync(contextFile, 'utf8')) as Record<string, AdapterContext>;
      return all[key] || { description: '', comments: [], pages: [] };
    },
  };
}
