import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { getJson, postJson } from '../../api/client';
import type { DialogProps } from '../../app/dialog';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, CHIP } from '../../app/ui';
import { safeHttpUrl } from '../../board/format';

const ERROR_TINT = 'bg-danger-soft text-danger';
const OK_TINT = 'bg-done text-done-ink';
const FIELD = 'w-full rounded-xl border border-line bg-bg p-2 text-sm text-text';
const EVENTS: ReviewEvent[] = ['COMMENT', 'REQUEST_CHANGES'];
const EVENT_LABELS: Record<ReviewEvent, string> = { COMMENT: 'Comment', REQUEST_CHANGES: 'Request changes' };
const QUERY_KEY = 'review-comments';

type ReviewEvent = 'COMMENT' | 'REQUEST_CHANGES';

// The shapes the review routes answer (server/src/routes/review.ts). The board checks them on the server.
interface SuggestedComment {
  id: string;
  path: string;
  line: number;
  severity: string;
  body: string;
  suggestion?: string;
}
interface WrongComment {
  id: string;
  reason: string;
}
interface Submitted {
  at: string;
  url: string;
}
interface InlineComment {
  path: string;
  line: number;
  body: string;
}
// The viewer's comments against the findings, once revealed (server/board/review-comments.ts compareFindings).
interface Comparison {
  both: { id: string; human: InlineComment }[];
  aiOnly: string[];
  humanOnly: InlineComment[];
}
// Before the reveal the route answers only the count of findings.
interface HiddenReply {
  hidden: true;
  count: number;
}
interface CommentsReply {
  hidden: false;
  event: ReviewEvent;
  summary: string;
  comments: SuggestedComment[];
  wrong: WrongComment[];
  submitted: Submitted | null;
  compare: Comparison | null;
}
// The reveal answers the comparison of this reveal only; the next GET reads it from the file, without the error.
interface RevealReply {
  compareError: string | null;
}
interface ReviewRequest {
  key: string;
  event: ReviewEvent;
  summary: string;
  comments: InlineComment[];
}
interface Preview {
  event: ReviewEvent;
  body: string;
  comments: InlineComment[];
  moved: number;
}
// The submit route answers the preview on a dry run, and the posted review's link otherwise.
interface SubmitReply {
  preview?: Preview;
  url?: string;
}

// What the user edits for one suggested comment: whether it is sent, and its body.
interface Draft {
  comment: SuggestedComment;
  checked: boolean;
  body: string;
}

// The fenced block GitHub renders as a one-click suggestion (docs/13 §5.1b).
function withSuggestion(body: string, suggestion: string): string {
  return `${body.trimEnd()}\n\n\`\`\`suggestion\n${suggestion.trimEnd()}\n\`\`\``;
}

export function ReviewCommentsDialog({ request }: DialogProps<'comments'>) {
  const { key } = request;
  // Kept here: the panel and the review unmount when the reveal's refetch arrives, and the error must outlive them.
  const [compareError, setCompareError] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [QUERY_KEY, key],
    queryFn: ({ signal }) => getJson<CommentsReply | HiddenReply>(`/api/review/comments?key=${encodeURIComponent(key)}`, undefined, signal),
  });
  return (
    <section className="flex flex-col gap-3 p-5">
      <h2 className="text-[17px] font-bold">{`Comment đề xuất · ${key}`}</h2>
      {query.isPending && <p className="text-muted">Đang tải…</p>}
      {query.isError && (
        <p role="alert" className={`rounded-xl px-3 py-2 text-sm ${ERROR_TINT}`}>
          {query.error.message}
        </p>
      )}
      {query.data?.hidden === true && <BlindPanel cardKey={key} count={query.data.count} onRevealed={setCompareError} />}
      {query.data?.hidden === false && <ReviewComments cardKey={key} reply={query.data} compareError={compareError} />}
    </section>
  );
}

interface BlindPanelProps {
  cardKey: string;
  count: number;
  onRevealed: (compareError: string | null) => void;
}

// Review mù (docs/13 §5.4 B): the findings stay hidden until the user opens them or skips the blind review.
function BlindPanel({ cardKey, count, onRevealed }: BlindPanelProps) {
  const queryClient = useQueryClient();
  const reveal = useMutation({
    mutationFn: (skip: boolean) => postJson<RevealReply>('/api/review/reveal', skip ? { key: cardKey, skip: true } : { key: cardKey }),
    onSuccess: (result) => {
      onRevealed(result.compareError);
      void queryClient.invalidateQueries({ queryKey: [QUERY_KEY, cardKey] });
    },
  });
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line p-4">
      <h3 className="text-sm font-bold">Review mù</h3>
      <p className="text-sm">{`AI đã có ${count} finding, đang ẩn. Tự review các phần 🔴 trong tab Tour và comment trên GitHub trước.`}</p>
      {reveal.isError && (
        <p role="alert" className={`rounded-xl px-3 py-2 text-sm ${ERROR_TINT}`}>
          {reveal.error.message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={reveal.isPending} onClick={() => reveal.mutate(false)} className={BTN_PRIMARY}>
          Mở kết quả AI
        </button>
        <button type="button" disabled={reveal.isPending} onClick={() => reveal.mutate(true)} className={BTN_SECONDARY}>
          Bỏ qua review mù
        </button>
        <span className="text-xs text-muted">Mỗi lần bỏ qua được ghi lại và tính vào tỉ lệ review mù.</span>
      </div>
    </section>
  );
}

// Holds the user's edits. Mounted once the reply arrives; a refetch only updates the props, not these edits.
function ReviewComments({ cardKey, reply, compareError }: { cardKey: string; reply: CommentsReply; compareError: string | null }) {
  const queryClient = useQueryClient();
  const [event, setEvent] = useState<ReviewEvent>(reply.event);
  const [summary, setSummary] = useState(reply.summary);
  const [drafts, setDrafts] = useState<Draft[]>(() => reply.comments.map((comment) => ({ comment, checked: true, body: comment.body })));
  const [reasonOpenId, setReasonOpenId] = useState<string | null>(null);
  const [reasonDraft, setReasonDraft] = useState('');
  const [preview, setPreview] = useState<{ request: ReviewRequest; preview: Preview } | null>(null);
  const [sent, setSent] = useState<Submitted | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const wasPreviewing = useRef(false);

  // Focus moves to the confirmation panel when it opens, and back to the send button when the user returns.
  useEffect(() => {
    if (preview) headingRef.current?.focus();
    else if (wasPreviewing.current) sendRef.current?.focus();
    wasPreviewing.current = preview !== null;
  }, [preview]);

  const wrongById = new Map(reply.wrong.map((w) => [w.id, w]));
  const matchById = new Map((reply.compare?.both ?? []).map((pair) => [pair.id, pair.human]));
  const missedIds = new Set(reply.compare?.aiOnly ?? []);
  const submitted = sent ?? reply.submitted;
  const isLocked = busy || submitted !== null;
  const sendList = drafts.filter((d) => d.checked && !wrongById.has(d.comment.id));
  const request: ReviewRequest = {
    key: cardKey,
    event,
    summary,
    comments: sendList.map((d) => ({
      path: d.comment.path,
      line: d.comment.line,
      body: d.comment.suggestion ? withSuggestion(d.body, d.comment.suggestion) : d.body,
    })),
  };

  const patchDraft = (id: string, patch: Partial<Omit<Draft, 'comment'>>) =>
    setDrafts((prev) => prev.map((d) => (d.comment.id === id ? { ...d, ...patch } : d)));

  // Runs one request; a failure is shown in the dialog and returns null.
  async function run<T>(task: () => Promise<T>): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      return await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không gửi được yêu cầu');
      return null;
    } finally {
      setBusy(false);
    }
  }

  const refetch = () => queryClient.invalidateQueries({ queryKey: [QUERY_KEY, cardKey] });

  async function markWrong(id: string) {
    const result = await run(() => postJson('/api/review/wrong', { key: cardKey, id, reason: reasonDraft.trim() }));
    if (!result) return;
    setReasonOpenId(null);
    setReasonDraft('');
    void refetch();
  }

  // Dry run: the server builds the exact payload; nothing is posted until the user confirms it.
  async function showPreview() {
    const result = await run(() => postJson<SubmitReply>('/api/review/submit', { ...request, dryRun: true }));
    if (result?.preview) setPreview({ request, preview: result.preview });
  }

  async function confirmSend() {
    if (!preview) return;
    const result = await run(() => postJson<SubmitReply>('/api/review/submit', preview.request));
    if (!result?.url) return;
    setSent({ at: new Date().toISOString(), url: result.url });
    setPreview(null);
    void refetch();
  }

  const submittedHref = submitted ? safeHttpUrl(submitted.url) : null;

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className={`rounded-xl px-3 py-2 text-sm ${ERROR_TINT}`}>
          {error}
        </p>
      )}
      {submitted && (
        <p role="status" className={`rounded-xl px-3 py-2 text-sm ${OK_TINT}`}>
          {`Đã gửi lên PR lúc ${new Date(submitted.at).toLocaleString('vi-VN')}`}
          {submittedHref && (
            <>
              {' · '}
              <a href={submittedHref} target="_blank" rel="noreferrer" className="underline">
                Mở review trên GitHub
              </a>
            </>
          )}
        </p>
      )}
      {preview ? (
        <SendPreview
          preview={preview.preview}
          headingRef={headingRef}
          busy={busy}
          onBack={() => setPreview(null)}
          onConfirm={() => void confirmSend()}
        />
      ) : (
        <>
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-1 font-semibold">Kiểu review</legend>
            {EVENTS.map((value) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="review-event"
                  value={value}
                  checked={event === value}
                  disabled={isLocked}
                  onChange={() => setEvent(value)}
                />
                {EVENT_LABELS[value]}
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Tóm tắt
            <textarea rows={3} value={summary} disabled={isLocked} onChange={(e) => setSummary(e.target.value)} className={FIELD} />
          </label>
          {compareError && <p className="text-xs text-muted">{`Chưa so sánh được với comment trên PR: ${compareError}`}</p>}
          {reply.compare && <CompareSummary compare={reply.compare} />}
          {drafts.length === 0 && <p className="text-sm text-muted">Không có comment đề xuất</p>}
          <ul className="flex flex-col gap-3">
            {drafts.map((draft) => (
              <CommentRow
                key={draft.comment.id}
                draft={draft}
                wrong={wrongById.get(draft.comment.id)}
                match={matchById.get(draft.comment.id)}
                missed={missedIds.has(draft.comment.id)}
                disabled={isLocked}
                reasonOpen={reasonOpenId === draft.comment.id}
                reasonDraft={reasonDraft}
                onToggle={() => patchDraft(draft.comment.id, { checked: !draft.checked })}
                onBody={(body) => patchDraft(draft.comment.id, { body })}
                onOpenReason={() => setReasonOpenId(reasonOpenId === draft.comment.id ? null : draft.comment.id)}
                onReasonDraft={setReasonDraft}
                onSaveReason={() => void markWrong(draft.comment.id)}
              />
            ))}
          </ul>
          <div className="flex justify-end">
            <button ref={sendRef} type="button" disabled={isLocked} onClick={() => void showPreview()} className={BTN_PRIMARY}>
              {`Gửi lên PR (${sendList.length} comment)`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// The viewer's comments against the findings (docs/13 §5.4 B). The human-only list is data to improve the skill reviewer.
function CompareSummary({ compare }: { compare: Comparison }) {
  return (
    <section className="flex flex-col gap-2 rounded-xl bg-bg p-3 text-sm">
      <p>{`✅ cả hai thấy ${compare.both.length} · ⚠️ AI thấy, bạn bỏ sót ${compare.aiOnly.length} · 💡 bạn thấy, AI bỏ sót ${compare.humanOnly.length}`}</p>
      {compare.humanOnly.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-xs font-bold">💡 Bạn thấy, AI bỏ sót</h3>
          <p className="text-xs text-muted">Dữ liệu để cải thiện skill reviewer.</p>
          <ul className="flex flex-col gap-2">
            {compare.humanOnly.map((c) => (
              <li key={`${c.path}:${c.line}:${c.body}`} className="flex flex-col gap-1">
                <code className="font-mono text-xs">{`${c.path}:${c.line}`}</code>
                <p className="whitespace-pre-wrap text-sm">{c.body}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

interface CommentRowProps {
  draft: Draft;
  wrong: WrongComment | undefined;
  // The viewer's comment that matches this finding (both), and whether the viewer missed it (aiOnly).
  match: InlineComment | undefined;
  missed: boolean;
  disabled: boolean;
  reasonOpen: boolean;
  reasonDraft: string;
  onToggle: () => void;
  onBody: (body: string) => void;
  onOpenReason: () => void;
  onReasonDraft: (reason: string) => void;
  onSaveReason: () => void;
}

// One suggested comment: where it points, its severity, whether it is sent, its body, and the "Sai" mark.
function CommentRow({
  draft,
  wrong,
  match,
  missed,
  disabled,
  reasonOpen,
  reasonDraft,
  onToggle,
  onBody,
  onOpenReason,
  onReasonDraft,
  onSaveReason,
}: CommentRowProps) {
  const { comment } = draft;
  const where = `${comment.path}:${comment.line}`;
  return (
    <li className="flex flex-col gap-2 rounded-xl bg-bg p-3">
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-xs">{where}</code>
        {match && (
          <span role="img" aria-label="Cả hai thấy" className={`${CHIP} bg-done text-done-ink`}>
            ✅
          </span>
        )}
        {missed && (
          <span role="img" aria-label="AI thấy, bạn bỏ sót" className={`${CHIP} ${ERROR_TINT}`}>
            ⚠️
          </span>
        )}
        <span className={`${CHIP} bg-chip text-text`}>{comment.severity}</span>
        {wrong && <span className={`${CHIP} ${ERROR_TINT}`}>{`Sai: ${wrong.reason}`}</span>}
        <label className="ml-auto flex items-center gap-1 text-sm">
          <input type="checkbox" checked={draft.checked && !wrong} disabled={disabled || wrong !== undefined} onChange={onToggle} />
          Gửi
        </label>
        <button type="button" disabled={disabled} onClick={onOpenReason} aria-label={`Đánh dấu sai: ${where}`} className={BTN_GHOST}>
          Sai
        </button>
      </div>
      {reasonOpen && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label={`Lý do sai: ${where}`}
            value={reasonDraft}
            maxLength={2000}
            onChange={(e) => onReasonDraft(e.target.value)}
            className="min-h-9 flex-1 rounded-xl border border-line bg-panel px-3 text-sm text-text"
          />
          <button type="button" disabled={disabled || reasonDraft.trim() === ''} onClick={onSaveReason} className={BTN_SECONDARY}>
            Lưu lý do
          </button>
        </div>
      )}
      {match && (
        <blockquote className="whitespace-pre-wrap border-l-2 border-line pl-3 text-xs text-muted">{`Comment của bạn: ${match.body}`}</blockquote>
      )}
      <label className="flex flex-col gap-1 text-xs text-muted">
        Nội dung
        <textarea rows={3} value={draft.body} disabled={disabled} onChange={(e) => onBody(e.target.value)} className={FIELD} />
      </label>
      {comment.suggestion && (
        <div className="flex flex-col gap-1">
          <p className="text-xs text-muted">Gợi ý sửa — sẽ gửi kèm dưới dạng khối ```suggestion</p>
          <pre className="overflow-x-auto rounded-lg bg-panel p-2 text-xs">{comment.suggestion}</pre>
        </div>
      )}
    </li>
  );
}

interface SendPreviewProps {
  preview: Preview;
  headingRef: RefObject<HTMLHeadingElement | null>;
  busy: boolean;
  onBack: () => void;
  onConfirm: () => void;
}

// The exact review the server will post. Shown in place of the form until the user confirms or goes back.
function SendPreview({ preview, headingRef, busy, onBack, onConfirm }: SendPreviewProps) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line p-4">
      <h3 ref={headingRef} tabIndex={-1} className="text-sm font-bold outline-none">
        Xem trước — chưa gửi
      </h3>
      <p className="text-sm">
        Kiểu review: <strong>{EVENT_LABELS[preview.event]}</strong>
      </p>
      <pre className="whitespace-pre-wrap rounded-xl bg-bg p-3 text-sm">{preview.body}</pre>
      {preview.comments.map((c) => (
        <div key={`${c.path}:${c.line}`} className="flex flex-col gap-1">
          <code className="font-mono text-xs">{`${c.path}:${c.line}`}</code>
          <pre className="whitespace-pre-wrap rounded-xl bg-bg p-3 text-sm">{c.body}</pre>
        </div>
      ))}
      {preview.moved > 0 && <p className="text-sm text-muted">{`${preview.moved} comment nằm ngoài diff đã chuyển vào tóm tắt`}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onBack} disabled={busy} className={BTN_GHOST}>
          Quay lại
        </button>
        <button type="button" onClick={onConfirm} disabled={busy} className={BTN_PRIMARY}>
          Xác nhận gửi
        </button>
      </div>
    </section>
  );
}
