import * as Dialog from '@radix-ui/react-dialog';
import type { BoardState } from '@work-monitor/shared';
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useDialogActions } from '../../app/dialog';
import { Search } from '../../app/icons';
import { useToast } from '../../app/toast';
import { buildCommands, type Command, type CommandGroup, filterCommands } from './commands';

const FLASH_CLASSES = ['ring-2', 'ring-accent'];
const FLASH_MS = 1200;

// Scrolls the card into view and flashes its ring. A card in a folded column is not rendered, so nothing happens.
function focusCard(key: string): void {
  const article = [...document.querySelectorAll<HTMLElement>('article[data-key]')].find((el) => el.dataset.key === key);
  if (!article) return;
  article.scrollIntoView({ block: 'center' });
  article.classList.add(...FLASH_CLASSES);
  setTimeout(() => article.classList.remove(...FLASH_CLASSES), FLASH_MS);
}

interface Run {
  group: CommandGroup;
  start: number;
  items: Array<{ command: Command; index: number }>;
}

// Consecutive results of one group share a heading.
function groupRuns(results: Command[]): Run[] {
  const runs: Run[] = [];
  results.forEach((command, index) => {
    const last = runs.at(-1);
    if (last?.group === command.group) last.items.push({ command, index });
    else runs.push({ group: command.group, start: index, items: [{ command, index }] });
  });
  return runs;
}

function PaletteBody({ commands, onRun }: { commands: Command[]; onRun: (command: Command) => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const results = filterCommands(commands, query);
  const index = Math.min(active, results.length - 1);
  const activeId = results.length ? `${listId}-${index}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    // Enter during an IME composition (Vietnamese typing) picks a candidate, not a command.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!results.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[index]) onRun(results[index]);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-line px-5">
        <Search className="h-4 w-4 text-muted" />
        <input
          role="combobox"
          aria-label="Tìm lệnh"
          aria-expanded={results.length > 0}
          aria-autocomplete="list"
          aria-controls={results.length ? listId : undefined}
          aria-activedescendant={activeId}
          value={query}
          placeholder="Tìm lệnh hoặc task… (Ctrl K)"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="w-full bg-transparent py-4 text-[15px] text-text outline-none placeholder:text-muted"
        />
      </div>
      {results.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-muted">Không có lệnh nào</p>
      ) : (
        <div role="listbox" id={listId} aria-label="Lệnh" className="max-h-[340px] overflow-y-auto p-2">
          {groupRuns(results).map((run) => (
            <div key={run.start}>
              <div aria-hidden="true" className="px-3 pb-1 pt-2 text-xs font-semibold text-muted">
                {run.group}
              </div>
              {run.items.map(({ command, index: i }) => (
                <button
                  type="button"
                  key={command.id}
                  id={`${listId}-${i}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === index}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => onRun(command)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm ${i === index ? 'bg-accent/10 text-text ring-1 ring-accent' : ''}`}
                >
                  <span className="truncate">{command.label}</span>
                  {command.hint && <span className="flex-none text-xs text-muted">{command.hint}</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Ctrl+K (Cmd+K on mac) opens the command palette. It has its own dialog, so it can open over the board and never replaces
// a card dialog.
export function CommandPalette({ state }: { state: BoardState | undefined }) {
  const [isOpen, setIsOpen] = useState(false);
  // A command that ran may open a dialog: then the palette must not hand focus back over that dialog.
  const ran = useRef(false);
  const { open } = useDialogActions();
  const toast = useToast();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      ran.current = false;
      setIsOpen((wasOpen) => !wasOpen);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commands = buildCommands(state, {
    open,
    toast,
    focusCard,
    openUrl: (url) => window.open(url, '_blank', 'noopener,noreferrer'),
  });

  const run = (command: Command) => {
    ran.current = true;
    setIsOpen(false);
    command.run();
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={setIsOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#2b2620]/30" />
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            if (ran.current) e.preventDefault();
          }}
          className="fixed left-1/2 top-[12vh] z-40 w-[min(640px,94vw)] -translate-x-1/2 overflow-hidden rounded-[20px] border border-line bg-panel text-text shadow-card"
        >
          <Dialog.Title className="sr-only">Tìm lệnh</Dialog.Title>
          <PaletteBody commands={commands} onRun={run} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
