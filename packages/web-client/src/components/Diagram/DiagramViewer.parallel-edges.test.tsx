import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import type { SModelRoot } from '@systemodel/shared-types';
import DiagramViewer from './DiagramViewer';
import { mockNode } from '../../test-utils/mock-model';

vi.mock('elkjs/lib/elk.bundled.js', () => ({
  default: class {
    layout(graph: { children?: unknown[] }) {
      let i = 0;
      const place = (n: Record<string, unknown>): Record<string, unknown> => ({
        ...n, x: 300 * (i++), y: 0,
        width: (n.width as number) ?? 100,
        height: (n.height as number) ?? 40,
        children: ((n.children as Record<string, unknown>[]) ?? []).map(place),
      });
      return Promise.resolve(place(graph as Record<string, unknown>));
    }
  },
}));

afterEach(cleanup);

function parallelModel(n: number): SModelRoot {
  const edges = Array.from({ length: n }, (_, i) => ({
    type: 'edge', id: `e${i}`, sourceId: 'part__a', targetId: 'part__b', cssClasses: ['dependency'], children: [],
  }));
  return { type: 'graph', id: 'test-root', children: [mockNode('part__a'), mockNode('part__b'), ...edges] } as SModelRoot;
}

const edgeShapes = (c: HTMLElement) =>
  [...c.querySelectorAll('path[stroke="transparent"]')].map((p) => p.getAttribute('d') ?? '');

describe('DiagramViewer parallel edges (nested view)', () => {
  it('fans edges between the same two boxes out as separate curves', async () => {
    const { container } = render(<DiagramViewer model={parallelModel(3)} viewMode="nested" />);
    await waitFor(() => expect(edgeShapes(container)).toHaveLength(3));
    const shapes = edgeShapes(container);
    expect(new Set(shapes).size).toBe(3);
    expect(shapes.filter((d) => /[CQ]/.test(d)).length).toBeGreaterThanOrEqual(2);
  });
});
