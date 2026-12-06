import { useQuery } from '@tanstack/react-query';
import type { Agent, AgentBody, BoardState } from '@work-monitor/shared';
import { useRef, useState } from 'react';
import { ApiError, getJson, postJson } from '../../api/client';
import { STATE_KEY } from '../../api/useBoardState';
import { CloseButton } from '../../app/CloseButton';
import { type DialogProps, useDialogActions } from '../../app/dialog';
import { Editor, Gear } from '../../app/icons';
import { useToast } from '../../app/toast';
import { BTN_SECONDARY, CARD_BTN, DIALOG_HEAD, PILL } from '../../app/ui';

type Runner = Extract<NonNullable<BoardState['runner']>, { enabled: true }>;
type HarnessInfo = { scoped?: boolean; summary?: string | null };

// The controls of one row. The select shows '' for the default harness, as the old board did.
interface Draft {
  harness: string;
  model: string;
  agent: string;
  enabled: boolean;
}

function draftOf(a: Agent): Draft {
  return {
    harness: a.harness === a.defaultHarness ? '' : (a.harness ?? ''),
    model: a.model ?? '',
    agent: a.agent ?? '',
    enabled: a.enabled ?? false,
  };
}

// The harnesses an enabled agent uses whose permissions the board cannot restrict, with the setup agent's declaration.
function unscopedHarnesses(runner: Runner): { harness: string; info: HarnessInfo }[] {
  const names = new Set((runner.agents ?? []).filter((a) => a.enabled).map((a) => a.harness ?? ''));
  return [...names].flatMap((harness) => {
    const info = runner.harnessInfo?.[harness] as HarnessInfo | undefined;
    return info && !info.scoped ? [{ harness, info }] : [];
  });
}

// One row: the controls keep what the user typed. The server state (SSE) does not overwrite them; only a refused save does.
function AgentRow({ agent, runner, onEdit }: { agent: Agent; runner: Runner; onEdit: (name: string) => void }) {
  const latest = useRef(agent);
  latest.current = agent;
  const [draft, setDraft] = useState<Draft>(() => draftOf(agent));
  const [pending, setPending] = useState(false);
  const toast = useToast();

  const labelOf = (id: string) => runner.actions?.find((x) => x.id === id)?.label ?? id;
  // Harness whose permissions the board cannot restrict: say so, with the setup agent's declaration when there is one.
  const info = runner.harnessInfo?.[agent.harness ?? ''] as HarnessInfo | undefined;
  const harnessOptions: [string, string][] = [
    ['', `Mặc định (${agent.defaultHarness ?? ''})`],
    ...(runner.harnesses ?? []).map((h): [string, string] => [h, h]),
  ];

  async function save(next: Draft) {
    setDraft(next);
    setPending(true);
    try {
      await postJson('/api/agents', {
        name: agent.name,
        harness: next.harness,
        model: next.model.trim(),
        agent: next.agent.trim(),
        enabled: next.enabled,
      } satisfies AgentBody);
    } catch (err) {
      // Old board: the reason is toasted and the controls go back to what the server has.
      toast(err instanceof ApiError ? err.reason : 'Không lưu được agent');
      setDraft(draftOf(latest.current));
    } finally {
      setPending(false);
    }
  }

  const head = (
    <>
      <div>
        <b>{agent.name}</b>
      </div>
      {agent.description && <div className="text-xs text-muted">{agent.description}</div>}
      {info && !info.scoped && <div className="text-xs font-semibold text-you-line">⚠ quyền do harness</div>}
      <div>
        <button type="button" className={`${BTN_SECONDARY} ${CARD_BTN}`} onClick={() => onEdit(agent.name)}>
          <Editor />
          Sửa skill
        </button>
      </div>
    </>
  );

  if (!agent.actions.length) {
    return (
      <div data-agent={agent.name} className="grid gap-2 rounded-xl bg-bg p-3">
        {head}
        <div className="text-xs text-muted">Chưa có nút trên board</div>
      </div>
    );
  }

  return (
    <div data-agent={agent.name} className="grid gap-2 rounded-xl bg-bg p-3">
      {head}
      <div className="flex flex-wrap gap-1.5">
        {agent.actions.map((id) => (
          <span key={id} className={`${PILL} bg-chip`}>
            {labelOf(id)}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2 text-sm">
        <label className="flex items-center gap-1.5">
          Harness
          <select
            className="min-h-8"
            aria-label={`Harness · ${agent.name}`}
            value={draft.harness}
            disabled={pending}
            onChange={(e) => void save({ ...draft, harness: e.target.value })}
          >
            {harnessOptions.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5">
          Model
          <input
            type="text"
            className="w-[150px] max-w-full"
            placeholder="mặc định"
            maxLength={80}
            aria-label={`Model · ${agent.name}`}
            value={draft.model}
            disabled={pending}
            onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            onBlur={(e) => {
              const model = e.target.value.trim();
              if (model !== (agent.model ?? '').trim()) void save({ ...draft, model });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
        <label className="flex items-center gap-1.5">
          Agent của harness (tuỳ chọn)
          <input
            type="text"
            className="w-[150px] max-w-full"
            placeholder="mặc định"
            maxLength={64}
            aria-label={`Agent của harness · ${agent.name}`}
            value={draft.agent}
            disabled={pending}
            onChange={(e) => setDraft({ ...draft, agent: e.target.value })}
            onBlur={(e) => {
              const agentName = e.target.value.trim();
              if (agentName !== (agent.agent ?? '').trim()) void save({ ...draft, agent: agentName });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={draft.enabled}
            disabled={pending}
            onChange={(e) => void save({ ...draft, enabled: e.target.checked })}
          />
          Bật
        </label>
      </div>
    </div>
  );
}

// ⚙ Agents: one row per skill in .agents/skills. Each change is saved on its own (POST /api/agents).
export function AgentsDialog(_: DialogProps<'agents'>) {
  const { close, open } = useDialogActions();
  const { data: state } = useQuery({
    queryKey: STATE_KEY,
    queryFn: ({ signal }) => getJson<BoardState>('/api/state', undefined, signal),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const runner = state?.runner?.enabled ? state.runner : null;
  // The warning for a harness that cannot restrict its permissions is shown once here, for the enabled agents that use it.
  const unscoped = runner ? unscopedHarnesses(runner) : [];

  return (
    <div className="flex flex-col gap-3 p-5">
      <div className={DIALOG_HEAD}>
        <div className="flex flex-1 items-center gap-2 text-[17px] font-bold">
          <Gear className="h-5 w-5" />
          Agents
        </div>
        <CloseButton onClick={close} />
      </div>
      {unscoped.map(({ harness, info }) => (
        <div key={harness} className="rounded-xl bg-you px-3 py-2 text-xs font-semibold text-you-line">
          ⚠️ Quyền do {harness} tự quyết — board không giới hạn được (verify / đọc Jira / lệnh shell theo config của {harness})
          <br />
          {info.summary ?? 'Chưa khai báo — chạy setup theo monitor/AGENT-SETUP.md'}
        </div>
      ))}
      <p className="text-xs text-muted">Lưu theo máy (~/.work-monitor/agents.json). Model để trống = mặc định của CLI.</p>
      <div className="flex flex-col gap-3">
        {!runner && <p className="text-sm text-muted">Runner chưa bật</p>}
        {runner &&
          ((runner.agents ?? []).length ? (
            (runner.agents ?? []).map((agent) => (
              <AgentRow
                key={agent.name}
                agent={agent}
                runner={runner}
                onEdit={(name) => open({ kind: 'skill', name, back: { kind: 'agents' } })}
              />
            ))
          ) : (
            <p className="text-sm text-muted">Không có skill nào trong thư mục skills.</p>
          ))}
      </div>
    </div>
  );
}
