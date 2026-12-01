import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';
import { getText } from '../../api/client';
import type { DialogProps } from '../../app/dialog';

// Pixels from the bottom that still count as "at the bottom" (same as the old board).
const BOTTOM_SLACK = 20;
const REFRESH_MS = 2000;

// The run log of a card, re-read every 2 s while the dialog is open (the agent is still writing it).
export function LogDialog({ request }: DialogProps<'log'>) {
  const { key } = request;
  const query = useQuery({
    queryKey: ['log', key],
    queryFn: ({ signal }) => getText(`/api/log?key=${encodeURIComponent(key)}`, signal),
    refetchInterval: REFRESH_MS,
  });
  const preRef = useRef<HTMLPreElement>(null);
  // Whether the reader is at the bottom, as of their last scroll. Text growing without a scroll does not change it.
  const atBottom = useRef(true);

  const onScroll = () => {
    const pre = preRef.current;
    if (pre) atBottom.current = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - BOTTOM_SLACK;
  };

  // Before paint, after every render (new text is a render): follow the tail only if the reader was at the bottom.
  useLayoutEffect(() => {
    const pre = preRef.current;
    if (pre && atBottom.current) pre.scrollTop = pre.scrollHeight;
  });

  const body = query.data ?? (query.error ? query.error.message : 'Đang tải…');

  return (
    <div className="flex max-h-[90vh] flex-col gap-3 p-5">
      <h2 className="text-sm font-semibold">{`Log · ${key}`}</h2>
      <pre
        ref={preRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded-md bg-chip p-3 font-mono text-xs leading-relaxed select-text"
      >
        {body}
      </pre>
    </div>
  );
}
