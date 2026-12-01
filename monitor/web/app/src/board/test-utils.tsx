import { type BoardState, BoardStateSchema } from '@work-monitor/shared';
import type { ReactNode } from 'react';
import fixtureJson from '../../../../shared/fixtures/state-mock.json';
import { DialogHost, DialogProvider } from '../app/dialog';

// The real /api/state output captured from the mock adapter (monitor/shared/fixtures).
export function loadFixture(): BoardState {
  return BoardStateSchema.parse(fixtureJson);
}

// Dialog context plus the dialog host, so a click on a doc button shows the placeholder dialog.
export function WithDialogs({ children }: { children: ReactNode }) {
  return (
    <DialogProvider>
      {children}
      <DialogHost />
    </DialogProvider>
  );
}
