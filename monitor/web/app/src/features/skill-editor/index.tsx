import { useQuery } from '@tanstack/react-query';
import type { SkillBody } from '@work-monitor/shared';
import { useId, useRef, useState } from 'react';
import { ApiError, getJson, postJson } from '../../api/client';
import { CloseButton } from '../../app/CloseButton';
import { type DialogProps, useDialogActions } from '../../app/dialog';
import { Editor } from '../../app/icons';
import { useToast } from '../../app/toast';
import { BTN_GHOST, BTN_PRIMARY } from '../../app/ui';

interface SkillSection {
  heading: string;
  body: string;
  locked: boolean;
}

// GET /api/skill: SKILL.md split into its editable parts. `version` must come back unchanged on save.
interface SkillData {
  ok: true;
  name: string;
  version: string;
  description: string;
  preamble: string;
  sections: SkillSection[];
}

const rowsFor = (text: string) => Math.min(20, text.split('\n').length + 1);
const headingText = (heading: string) => heading.replace(/^##\s*/, '');
const FIELD = 'w-full resize-y';
const ERROR_TINT = 'bg-[#fee2e2] text-[#991b1b] dark:bg-[#450a0a] dark:text-[#fecaca]';

// ✎ Sửa skill: the form keeps SKILL.md's structure. Locked sections are shown read-only and are sent back unchanged.
export function SkillDialog({ request }: DialogProps<'skill'>) {
  const { name } = request;
  const query = useQuery({
    queryKey: ['skill', name],
    queryFn: ({ signal }) => getJson<SkillData>(`/api/skill?name=${encodeURIComponent(name)}`, undefined, signal),
    refetchOnWindowFocus: false,
  });

  if (query.isError) {
    const err = query.error;
    return (
      <p role="alert" className="p-5 text-sm text-danger">
        {err instanceof ApiError ? err.reason : 'Không đọc được skill'}
      </p>
    );
  }
  if (!query.data) return <p className="p-5 text-muted">Đang tải…</p>;
  // Keyed to the file version: a newer file starts a fresh form.
  return <SkillForm key={query.data.version} skill={query.data} />;
}

function SkillForm({ skill }: { skill: SkillData }) {
  const { close } = useDialogActions();
  const toast = useToast();
  const ids = useId();
  const [description, setDescription] = useState(skill.description);
  const [preamble, setPreamble] = useState(skill.preamble);
  const [bodies, setBodies] = useState(() => skill.sections.map((s) => s.body));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref, not only the state: a second click before React re-renders must not send a second save.
  const inFlight = useRef(false);

  async function save() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    const body = {
      name: skill.name,
      version: skill.version,
      description,
      preamble,
      sections: skill.sections.map((s, i) => ({ heading: s.heading, body: s.locked ? s.body : (bodies[i] as string) })),
    } satisfies SkillBody;
    try {
      await postJson('/api/skill', body);
      toast(`Đã lưu ${skill.name}`, { ok: true });
      close();
    } catch (err) {
      // 409 (file changed) or a validation error: keep the form and its text so nothing typed is lost.
      setError(err instanceof ApiError ? err.reason : 'Không lưu được skill');
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-3">
        <h2 className="flex flex-1 items-center gap-2 text-[17px] font-bold">
          <Editor className="h-5 w-5" />
          {skill.name}
        </h2>
        <button type="button" className={BTN_GHOST} onClick={close}>
          Huỷ
        </button>
        <button type="button" className={BTN_PRIMARY} disabled={saving} onClick={() => void save()}>
          Lưu
        </button>
        <CloseButton onClick={close} />
      </div>
      <p className="text-xs text-muted">
        Lưu thẳng vào .agents/skills/{skill.name}/SKILL.md — lần chạy sau dùng bản mới. Xem / hoàn tác bằng git.
      </p>
      {error && (
        <p role="alert" className={`rounded-xl px-3 py-2 text-sm ${ERROR_TINT}`}>
          {error}
        </p>
      )}
      <div className="flex flex-col gap-3">
        <div className="text-xs text-muted">
          Tên <code>🔒 {skill.name}</code>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${ids}-desc`} className="text-sm">
            Description
          </label>
          <textarea
            id={`${ids}-desc`}
            aria-describedby={`${ids}-desc-hint`}
            className={FIELD}
            rows={3}
            maxLength={1024}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <span id={`${ids}-desc-hint`} className="text-xs text-muted">
            Một dòng — agent dùng để biết khi nào gọi skill. Nên viết tiếng Anh.
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${ids}-pre`} className="text-sm">
            Lời dặn chung
          </label>
          <textarea
            id={`${ids}-pre`}
            className={FIELD}
            rows={rowsFor(skill.preamble)}
            value={preamble}
            onChange={(e) => setPreamble(e.target.value)}
          />
        </div>
        {skill.sections.map((sec, i) =>
          sec.locked ? (
            <details key={sec.heading} className="rounded-xl bg-bg px-3 py-2 text-sm">
              <summary className="cursor-pointer text-muted">🔒 {headingText(sec.heading)} — board đọc phần này, không sửa được</summary>
              <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-panel p-2 font-mono text-xs">{sec.body}</pre>
            </details>
          ) : (
            <div key={sec.heading} className="flex flex-col gap-1.5">
              <label htmlFor={`${ids}-sec-${i}`} className="font-mono text-xs text-muted">
                {headingText(sec.heading)}
              </label>
              <textarea
                id={`${ids}-sec-${i}`}
                className={`${FIELD} font-mono text-xs`}
                rows={rowsFor(sec.body)}
                value={bodies[i]}
                onChange={(e) => setBodies(bodies.map((b, j) => (j === i ? e.target.value : b)))}
              />
            </div>
          ),
        )}
      </div>
    </div>
  );
}
