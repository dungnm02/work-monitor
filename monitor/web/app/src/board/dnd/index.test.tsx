import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DraggableCard } from './index';

// A card whose child renders a portal (as the run-note dialog does): the textarea is in document.body, but React
// events from it bubble through the card in the React tree.
function PortalCard({ onDragStart }: { onDragStart: () => void }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  return (
    <DndContext sensors={sensors} onDragStart={onDragStart}>
      <DraggableCard cardKey="ABC-101">
        <p>thẻ ABC-101</p>
        {createPortal(<textarea data-testid="t" />, document.body)}
      </DraggableCard>
    </DndContext>
  );
}

// Pull the pointer 50 px to the right in a few moves: well past the 5 px activation distance.
function pull(target: Element) {
  fireEvent.pointerDown(target, { clientX: 10, clientY: 10, button: 0, pointerId: 1, isPrimary: true });
  for (const x of [20, 35, 60]) {
    fireEvent.pointerMove(document, { clientX: x, clientY: 10, pointerId: 1, isPrimary: true });
  }
  fireEvent.pointerUp(document, { clientX: 60, clientY: 10, pointerId: 1, isPrimary: true });
}

describe('DraggableCard', () => {
  afterEach(cleanup);

  it('a pull that starts inside a portal does not drag the card', () => {
    const onDragStart = vi.fn();
    render(<PortalCard onDragStart={onDragStart} />);
    pull(screen.getByTestId('t'));
    expect(onDragStart).not.toHaveBeenCalled();
  });

  it('a pull that starts on the card itself still drags it', () => {
    const onDragStart = vi.fn();
    render(<PortalCard onDragStart={onDragStart} />);
    pull(screen.getByText('thẻ ABC-101'));
    expect(onDragStart).toHaveBeenCalledTimes(1);
  });
});
