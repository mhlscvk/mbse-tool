import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import DiagramViewer from './DiagramViewer';
import { createMockModel } from '../../test-utils/mock-model';

vi.mock('elkjs/lib/elk.bundled.js', () => ({
  default: class {
    layout(graph: unknown) { return Promise.resolve(graph); }
  },
}));

afterEach(cleanup);

describe('DiagramViewer: selecting and dragging stay apart', () => {
  const setup = () => {
    const onSelect = vi.fn();
    const { container } = render(<DiagramViewer model={createMockModel(['A1'])} onSelectedNodeChange={onSelect} />);
    return { onSelect, box: container.querySelector('[data-node-id="A1"]')! };
  };
  const press = (box: Element, toX: number) => {
    fireEvent.mouseDown(box, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(box, { buttons: 1, clientX: toX, clientY: 100 });
    fireEvent.mouseUp(box, { button: 0, clientX: toX, clientY: 100 });
    fireEvent.click(box, { clientX: toX, clientY: 100 });
  };

  it('selects on a click that barely moves', () => {
    const { onSelect, box } = setup();
    press(box, 102);
    expect(onSelect).toHaveBeenLastCalledWith('A1');
  });

  it('neither selects nor clears the selection when the view was dragged', () => {
    const { onSelect, box } = setup();
    press(box, 180);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
