import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiError, getJson, postJson } from '../../api/client';
import { BTN_PRIMARY, BTN_SECONDARY, CARD_BTN, PILL } from '../../app/ui';

type Choice = 'keep' | 'change' | 'ask-ba';

interface Question {
  id: string;
  text: string;
}

interface Decision {
  choice: Choice;
  note: string;
  question: string;
  at: string;
}

interface DecisionsReply {
  ok: true;
  questions: Question[];
  decisions: Record<string, Decision>;
}

// Same cap as the server (shared/src/api.ts DecisionBody).
const NOTE_MAX = 2000;
const CHOICE_BTN = `${BTN_SECONDARY} ${CARD_BTN} aria-pressed:bg-accent aria-pressed:text-on-accent`;
const SAVE_BTN = `${BTN_PRIMARY} ${CARD_BTN}`;

// The saved choice as text, so it does not rest on colour (docs/14 §2).
function chipText({ choice, note }: Decision): string {
  if (choice === 'change') return `✎ Sửa: ${note}`;
  return choice === 'keep' ? '✓ Giữ' : '↗ Gửi BA';
}

// The "Quyết định" panel of an agent doc: one row per question of its "Cần bạn quyết" alert (docs/14 §7 B).
// Saved answers go to .agent-work/<KEY>/decisions.json and reach the next run's prompt.
export function DecisionPanel({ docKey, file }: { docKey: string; file: string }) {
  const queryClient = useQueryClient();
  const queryKey = ['doc-decisions', docKey, file];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      getJson<DecisionsReply>(`/api/doc/decisions?key=${encodeURIComponent(docKey)}&file=${encodeURIComponent(file)}`, undefined, signal),
  });
  const save = useMutation({
    mutationFn: (answer: { id: string; choice: Choice; note: string }) =>
      postJson<{ ok: true; decisions: Record<string, Decision> }>('/api/doc/decision', { key: docKey, file, ...answer }),
    onSuccess: ({ decisions }) => queryClient.setQueryData<DecisionsReply>(queryKey, (old) => old && { ...old, decisions }),
  });

  if (!query.data || query.data.questions.length === 0) return null;
  const { questions, decisions } = query.data;
  return (
    <section aria-label="Quyết định" className="mb-4 rounded-xl border border-line bg-panel p-3">
      <h3 className="text-sm font-bold">Quyết định</h3>
      <ol className="mt-2 flex flex-col gap-3">
        {questions.map((question) => (
          <QuestionRow
            key={question.id}
            question={question}
            decision={decisions[question.id]}
            saving={save.isPending}
            onSave={(answer) => save.mutate({ id: question.id, ...answer })}
          />
        ))}
      </ol>
      {save.isError && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {save.error instanceof ApiError ? save.error.reason : String(save.error)}
        </p>
      )}
    </section>
  );
}

function QuestionRow({
  question,
  decision,
  saving,
  onSave,
}: {
  question: Question;
  decision: Decision | undefined;
  saving: boolean;
  onSave: (answer: { choice: Choice; note: string }) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(decision?.choice === 'change' ? decision.note : '');
  const noteId = useId();
  const isSaved = (choice: Choice) => decision?.choice === choice;

  const saveChange = () => {
    onSave({ choice: 'change', note: draft.trim() });
    setIsEditing(false);
  };

  return (
    <li className="flex flex-col gap-2">
      <p className="text-sm">{question.text}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={isSaved('keep')}
          disabled={saving}
          onClick={() => onSave({ choice: 'keep', note: '' })}
          className={CHOICE_BTN}
        >
          Giữ giả định
        </button>
        <button
          type="button"
          aria-pressed={isSaved('change')}
          aria-expanded={isEditing}
          disabled={saving}
          onClick={() => setIsEditing((open) => !open)}
          className={CHOICE_BTN}
        >
          Sửa
        </button>
        <button
          type="button"
          aria-pressed={isSaved('ask-ba')}
          disabled={saving}
          onClick={() => onSave({ choice: 'ask-ba', note: '' })}
          className={CHOICE_BTN}
        >
          Gửi BA
        </button>
        {decision && <span className={`${PILL} bg-chip text-text`}>{chipText(decision)}</span>}
      </div>
      {isEditing && (
        <div className="flex flex-col gap-2">
          <label htmlFor={noteId} className="text-sm text-muted">
            Nội dung sửa
          </label>
          <textarea
            id={noteId}
            rows={3}
            maxLength={NOTE_MAX}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="rounded-lg border border-line bg-bg p-2 text-sm"
          />
          <button type="button" disabled={saving || draft.trim() === ''} onClick={saveChange} className={`${SAVE_BTN} self-start`}>
            Lưu
          </button>
        </div>
      )}
    </li>
  );
}
