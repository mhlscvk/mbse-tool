import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const sendText = vi.hoisted(() => vi.fn());
vi.mock('../services/diagram-client.js', () => ({ diagramClient: { connect: () => {}, disconnect: () => {}, onModel: () => () => {}, onClear: () => () => {}, sendText } }));
vi.mock('../components/Editor/MonacoEditor.js', async () => {
  const React = await import('react');
  return { default: React.forwardRef((p: { value: string; readOnly?: boolean; onChange: (v: string) => void }, _ref: React.Ref<unknown>) => <textarea aria-label={p.readOnly ? 'çözüm metni' : 'kod'} readOnly={p.readOnly} value={p.value} onChange={(e) => p.onChange(e.target.value)} />) };
});
vi.mock('../components/Diagram/DiagramViewer.js', () => ({ default: () => null }));
vi.mock('../components/Layout/Header.js', () => ({ default: () => null }));

import i18n from '../i18n';
import en from '../i18n/en.json';
import tr from '../i18n/tr.json';
import TrainingPage from './TrainingPage';
import { useI18nStore } from '../store/i18n';
import { getTrainingTasks } from '../training/tasks';

const open = () => render(<MemoryRouter><TrainingPage /></MemoryRouter>);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const write = (text: string) => fireEvent.change(screen.getByLabelText('kod'), { target: { value: text } });
const solution = () => screen.queryByLabelText('çözüm metni');

beforeEach(() => { localStorage.clear(); sendText.mockClear(); });
afterEach(cleanup);

describe.each([['tr', tr], ['en', en]] as const)('a lesson (%s)', (lang, texts) => {
  const ui = texts.training_ui, tasks = getTrainingTasks(lang);
  beforeEach(async () => { await act(async () => { await i18n.changeLanguage(lang); useI18nStore.setState({ language: lang }); }); });

  it('comes without the solution and the hint; each is shown and hidden on its button', () => {
    open();
    expect(solution()).toBeNull();
    click(ui.btn_show_solution);
    expect(solution()).toHaveValue(tasks[0].targetCode);
    fireEvent.click(screen.getAllByRole('button', { name: ui.btn_hide_solution })[0]);
    expect(solution()).toBeNull();
    click(ui.btn_show_hint);
    click(ui.btn_hide_hint);
    expect(screen.getByRole('button', { name: ui.btn_show_hint })).toHaveAttribute('aria-expanded', 'false');
  });

  it('is checked with the button that is always there, and the next one hides its solution again', () => {
    open();
    click(texts.training.tab_elements.replace('{{count}}', '0'));
    click(ui.btn_check_answer);
    expect(screen.queryByRole('button', { name: ui.btn_next_task })).toBeNull();
    click(texts.training.tab_task);
    click(ui.btn_show_solution);
    write(tasks[0].targetCode);
    click(ui.btn_check_answer);
    click(ui.btn_next_task);
    expect(screen.getByText(tasks[1].title)).toBeInTheDocument();
    expect(solution()).toBeNull();
  });
});

describe('progress and views', () => {
  beforeEach(async () => { await act(async () => { await i18n.changeLanguage('tr'); useI18nStore.setState({ language: 'tr' }); }); });

  it('saved earlier is kept: the task, what is done and the code', () => {
    localStorage.setItem('training:taskIndex', '3');
    localStorage.setItem('training:completedTasks', '[0,1,2]');
    localStorage.setItem('training:taskCodes', '{"3":"benim kodum"}');
    open();
    expect(screen.getByLabelText('kod')).toHaveValue('benim kodum');
    click(tr.training_ui.btn_show_solution);
    write('benim yeni kodum');
    expect(JSON.parse(localStorage.getItem('training:taskCodes')!)).toEqual({ 3: 'benim yeni kodum' });
    expect(localStorage.getItem('training:completedTasks')).toBe('[0,1,2]');
    expect(localStorage.getItem('training:taskIndex')).toBe('3');
  });

  it('the list of views is there only in a lesson about views, and changes the diagram', () => {
    open();
    expect(screen.queryByTitle(tr.editor.view)).toBeNull();
    cleanup();
    const at = getTrainingTasks('tr').findIndex((x) => x.concept.includes('view def'));
    localStorage.setItem('training:taskIndex', String(at));
    open();
    fireEvent.click(screen.getByTitle(tr.editor.view));
    fireEvent.click(screen.getByRole('option', { name: new RegExp(tr.editor.view_browser) }));
    expect(sendText).toHaveBeenLastCalledWith('training://vehicle', expect.any(String), 'browser');
  });
});
