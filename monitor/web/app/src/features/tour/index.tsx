import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { ApiError, getJson, getText, postJson } from '../../api/client';
import type { DialogProps } from '../../app/dialog';
import { splitDiff } from '../diff/parse';
import { Markdown } from '../doc/Markdown';
import { HunkRow } from './Hunk';
import { hunkBody, hunkId, type TourMark, type TourReply, type TourStateReply } from './tour';

const ERROR = 'rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger';

// The PR tour of a review card (docs/13 §5.4 A): what the PR is for, its groups in reading order, and the hunks of each.
// The reader marks a group "Đã hiểu" and raises a 🟢 hunk to 🔴; both are saved on the server at once.
export function TourDialog({ request }: DialogProps<'tour'>) {
  const { key } = request;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['tour', key],
    queryFn: ({ signal }) => getJson<TourReply>(`/api/review/tour?key=${encodeURIComponent(key)}`, undefined, signal),
  });
  // The same request as the Diff tab, so the two tabs share one cached diff.
  const diff = useQuery({
    queryKey: ['diff', key],
    queryFn: ({ signal }) => getText(`/api/diff?key=${encodeURIComponent(key)}`, signal),
  });
  const mark = useMutation({
    mutationFn: (body: TourMark) => postJson<TourStateReply>('/api/review/tour', { key, ...body }),
    onSuccess: ({ state }) => queryClient.setQueryData<TourReply>(['tour', key], (old) => old && { ...old, state }),
  });
  const diffFiles = useMemo(() => splitDiff(diff.data ?? '').files, [diff.data]);

  if (query.isPending) return <p className="p-5 text-muted">Đang tải…</p>;
  if (query.isError)
    return (
      <p role="alert" className={`m-5 ${ERROR}`}>
        {errorText(query.error)}
      </p>
    );

  const { tour, state } = query.data;
  const understood = new Set(state.understood);
  const raised = new Set(state.raised);
  const understoodCount = tour.groups.filter((group) => understood.has(group.id)).length;

  return (
    <div className="flex flex-col gap-4 p-5">
      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-bold">Mục đích</h3>
        <p className="whitespace-pre-wrap text-sm">{tour.purpose}</p>
      </section>
      <p className="text-sm text-muted">{`Đã hiểu ${understoodCount}/${tour.groups.length} nhóm`}</p>
      {mark.isError && (
        <p role="alert" className={ERROR}>
          {errorText(mark.error)}
        </p>
      )}
      {diff.isError && (
        <p role="alert" className={ERROR}>
          Không tải được diff, các hunk chỉ hiện tiêu đề
        </p>
      )}
      {tour.groups.map((group, index) => (
        <section key={group.id} className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-[15px] font-bold">{`${index + 1}. ${group.title}`}</h3>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={understood.has(group.id)}
                disabled={mark.isPending}
                onChange={(event) => mark.mutate({ understood: { group: group.id, value: event.target.checked } })}
              />
              Đã hiểu
            </label>
          </header>
          {group.why && <p className="whitespace-pre-wrap text-sm">{group.why}</p>}
          {group.mermaid && <Markdown source={`\`\`\`mermaid\n${group.mermaid}\n\`\`\``} />}
          {group.hunks.map((hunk) => {
            const id = hunkId(hunk.file, hunk.newStart);
            const fileText = diffFiles.find((file) => file.path === hunk.file)?.text;
            return (
              <HunkRow
                key={id}
                hunk={hunk}
                raised={raised.has(id)}
                lines={fileText === undefined ? null : hunkBody(fileText, hunk.newStart)}
                disabled={mark.isPending}
                onRaise={(value) => mark.mutate({ raise: { hunk: id, value } })}
              />
            );
          })}
        </section>
      ))}
    </div>
  );
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) return err.reason;
  return err instanceof Error ? err.message : String(err);
}
