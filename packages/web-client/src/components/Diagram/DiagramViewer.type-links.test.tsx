import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import type { SModelRoot } from '@systemodel/shared-types';
import DiagramViewer from './DiagramViewer';
import { mockNode } from '../../test-utils/mock-model';

vi.mock('elkjs/lib/elk.bundled.js', () => ({
  default: class {
    layout(graph: { children?: unknown[] }) {
      let i = 0;
      const place = (n: Record<string, unknown>): Record<string, unknown> => ({
        ...n, x: 200 * (i++), y: 0,
        width: (n.width as number) ?? 100,
        height: (n.height as number) ?? 40,
        children: ((n.children as Record<string, unknown>[]) ?? []).map(place),
      });
      return Promise.resolve(place(graph as Record<string, unknown>));
    }
  },
}));

afterEach(cleanup);

// A "usage : Type" edge (typereference) next to an ordinary reference edge.
function modelWithTypeEdge(): SModelRoot {
  return {
    type: 'graph',
    id: 'test-root',
    children: [
      mockNode('part__motor'),
      mockNode('def__Motor'),
      mockNode('def__Other'),
      { type: 'edge', id: 'e-type', sourceId: 'part__motor', targetId: 'def__Motor', cssClasses: ['typereference'], children: [] },
      { type: 'edge', id: 'e-ref', sourceId: 'part__motor', targetId: 'def__Other', cssClasses: ['dependency'], children: [] },
    ] as SModelRoot['children'],
  };
}

const edgeHits = (c: HTMLElement) => c.querySelectorAll('path[stroke="transparent"]').length;
const toggle = (c: HTMLElement) => c.querySelector('button[title="Show the lines from each usage to its type"]') as HTMLElement | null;

describe('DiagramViewer type links (nested view)', () => {
  it('hides usage-to-type edges by default and shows them after the toggle', async () => {
    const { container } = render(<DiagramViewer model={modelWithTypeEdge()} viewMode="nested" />);
    await waitFor(() => expect(edgeHits(container)).toBe(1));
    fireEvent.click(toggle(container)!);
    await waitFor(() => expect(edgeHits(container)).toBe(2));
    fireEvent.click(container.querySelector('button[title="Hide the lines from each usage to its type (the type is already written in the box)"]')!);
    await waitFor(() => expect(edgeHits(container)).toBe(1));
  });

  it('hides type edges and other relations in the tree view until the button', async () => {
    const { container } = render(<DiagramViewer model={modelWithTypeEdge()} viewMode="tree" />);
    await waitFor(() => expect(edgeHits(container)).toBe(0));
    expect(toggle(container)).toBeNull();
    fireEvent.click(container.querySelector('button[title="Show all relation lines"]')!);
    await waitFor(() => expect(edgeHits(container)).toBe(2));
    expect(toggle(container)).toBeNull();
  });
});
