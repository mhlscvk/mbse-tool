import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VIEWS } from './ViewPicker';
import ViewSettings from './ViewSettings';
import ElementPanel from './ElementPanel';
import i18n from '../../i18n';
import en from '../../i18n/en.json';
import tr from '../../i18n/tr.json';

beforeEach(async () => { await i18n.changeLanguage('en'); });
afterEach(cleanup);

it.each([['tr', tr], ['en', en]])('every view has a name and a sentence (%s)', (_lang, texts) => {
  const editor = texts.editor as Record<string, unknown>;
  expect(VIEWS).toHaveLength(8);
  for (const [view] of VIEWS) for (const end of ['', '_detail']) expect(editor[`view_${view.replace('-', '_')}${end}`]).toEqual(expect.any(String));
});

describe('view settings', () => {
  const show = () => {
    const seen = { onMode: vi.fn(), legend: vi.fn(), reset: vi.fn() };
    render(<ViewSettings mode="nested" onMode={seen.onMode} buttonStyle={{}}
      switches={[{ key: 'legend', label: 'Legend', detail: 'd', on: true, toggle: seen.legend }]}
      actions={[{ key: 'reset', label: 'Reset', run: seen.reset }]} />);
    fireEvent.click(screen.getByRole('button'));
    return seen;
  };

  it('has the layout, the switches and the actions', () => {
    const seen = show();
    expect(screen.getByRole('radio', { name: /^Nested/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /^Tree/ }));
    expect(seen.onMode).toHaveBeenCalledWith('tree');
    expect(screen.getByRole('checkbox', { name: /^Legend/ })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(seen.legend).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(seen.reset).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('Escape closes it and gives the focus back', () => {
    show();
    screen.getByRole('checkbox').focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^View settings/ }));
  });
});

it('elements, relations and saved views open from one button, as tabs for the arrow keys', () => {
  const none = new Set<string>(), no = () => {};
  render(<ElementPanel nodes={[]} edges={[]} hiddenNodeIds={none} hiddenEdgeIds={none} onToggleNode={no} onToggleGroup={no} onToggleAll={no} onToggleEdge={no} onToggleEdgeGroup={no} viewStorageKey="t" />);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getAllByRole('tab')).toHaveLength(3);
  const chosen = () => screen.getByRole('tab', { selected: true });
  expect(chosen()).toHaveTextContent('Elements');
  chosen().focus();
  fireEvent.keyDown(chosen(), { key: 'ArrowLeft' });
  expect(chosen()).toHaveTextContent('Views');
  expect(document.activeElement).toBe(chosen());
  fireEvent.keyDown(chosen(), { key: 'ArrowRight' });
  expect(chosen()).toHaveTextContent('Elements');
});
