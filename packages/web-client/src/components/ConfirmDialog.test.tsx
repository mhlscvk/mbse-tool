import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import { chooseDialog, confirmDialog, ConfirmDialogHost, promptDialog } from './ConfirmDialog';

const action = vi.fn();
const pageKeys = vi.fn();
let danger: boolean;
let leave: (to: string) => void;

function Page() {
  leave = useNavigate();
  const run = async () => { if (await confirmDialog({ message: 'Silinsin mi?\n\nEmin misin?', danger })) action(); };
  return (
    <>
      <button onClick={run}>sil</button>
      <button>başka</button>
    </>
  );
}

const ask = async (isDanger = true) => {
  danger = isDanger;
  render(<MemoryRouter><Page /><ConfirmDialogHost /></MemoryRouter>);
  screen.getByText('sil').focus();
  await act(async () => { fireEvent.click(screen.getByText('sil'), { detail: 1 }); });
  return screen.getByRole('alertdialog');
};
const click = (el: Element, detail = 1) => act(async () => { fireEvent.click(el, { detail }); });
const ok = () => screen.getByText('common.ok');
const cancel = () => screen.getByText('common.cancel');
const closed = () => expect(screen.queryByRole('alertdialog')).toBeNull();

beforeEach(() => { vi.resetAllMocks(); document.addEventListener('keydown', pageKeys); });
afterEach(() => { cleanup(); document.removeEventListener('keydown', pageKeys); });

describe('confirmDialog', () => {
  it('waits for the answer, runs once on yes and gives the focus back', async () => {
    const box = await ask();
    expect(action).not.toHaveBeenCalled();
    expect(box).toHaveAttribute('aria-modal', 'true');
    expect(box).toHaveAccessibleName('common.confirm_title');
    expect(box).toHaveAccessibleDescription('Silinsin mi? Emin misin?');
    const yes = ok();
    await click(yes);
    await click(yes, 2);
    expect(action).toHaveBeenCalledTimes(1);
    closed();
    expect(screen.getByText('sil')).toHaveFocus();
  });

  it('puts the first focus on Cancel for a deleting action, else on OK', async () => {
    await ask();
    expect(cancel()).toHaveFocus();
    cleanup();
    await ask(false);
    expect(ok()).toHaveFocus();
  });

  it.each([
    ['Cancel', () => fireEvent.click(cancel())],
    ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
    ['a click outside', () => fireEvent.mouseDown(screen.getByRole('alertdialog').parentElement!, { detail: 1 })],
    ['leaving the page', () => leave('/other')],
  ])('%s means no', async (_name, act_) => {
    await ask();
    await act(async () => { act_(); });
    closed();
    expect(action).not.toHaveBeenCalled();
    expect(screen.getByText('sil')).toHaveFocus();
  });

  it('a click inside the box is not an answer', async () => {
    // Cancelled, so the browser does not take the focus off the buttons.
    expect(fireEvent.mouseDown(await ask(), { detail: 1 })).toBe(false);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('the second click of the double click that opened it is not an answer', async () => {
    const box = await ask();
    await click(ok(), 2);
    fireEvent.mouseDown(box.parentElement!, { detail: 2 });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
  });

  it('the second click of a double click on OK does not reach the page below', async () => {
    await ask();
    await click(ok());
    await click(screen.getByText('sil'), 2);
    closed();
    await click(screen.getByText('sil'));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('refuses a second question while one is open', async () => {
    await ask();
    await expect(confirmDialog({ message: 'x' })).resolves.toBe(false);
    await click(ok());
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('keeps Tab and the focus inside, and its keys away from the page', async () => {
    await ask();
    fireEvent.keyDown(cancel(), { key: 'Tab' });
    expect(ok()).toHaveFocus();
    fireEvent.keyDown(ok(), { key: 'Tab', shiftKey: true });
    expect(cancel()).toHaveFocus();
    act(() => screen.getByText('başka').focus());
    expect(cancel()).toHaveFocus();
    // A held Enter must not answer: its default action (the click) is cancelled.
    expect(fireEvent.keyDown(cancel(), { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(cancel(), { key: 'Enter' })).toBe(true);
    expect(pageKeys).not.toHaveBeenCalled();
  });

  it('is "no" without a host', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(confirmDialog({ message: 'x' })).resolves.toBe(false);
    expect(error).toHaveBeenCalled();
  });
});

describe('promptDialog and chooseDialog', () => {
  const answers = vi.fn();
  const open = async (question: () => Promise<unknown>) => {
    answers.mockReset();
    render(<MemoryRouter><button>aç</button><ConfirmDialogHost /></MemoryRouter>);
    screen.getByText('aç').focus();
    await act(async () => { void question().then(answers); });
  };
  const text = () => screen.getByRole<HTMLInputElement>('textbox');

  it('starts with the current name selected and returns the text as typed', async () => {
    await open(() => promptDialog({ message: 'Yeni ad:', value: 'Eski' }));
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Yeni ad:');
    expect(text()).toHaveAccessibleName('Yeni ad:');
    expect(text()).toHaveFocus();
    expect([text().value, text().selectionStart, text().selectionEnd]).toEqual(['Eski', 0, 4]);
    fireEvent.change(text(), { target: { value: ' Yeni ' } });
    expect(answers).not.toHaveBeenCalled();
    await click(ok());
    expect(answers.mock.calls).toEqual([[' Yeni ']]);
    expect(screen.getByText('aç')).toHaveFocus();
  });

  it('tells an empty text from Cancel, as prompt() does', async () => {
    await open(() => promptDialog({ message: 'Ad:' }));
    await click(ok());
    expect(answers).toHaveBeenLastCalledWith('');
    cleanup();
    await open(() => promptDialog({ message: 'Ad:' }));
    await act(async () => { fireEvent.keyDown(text(), { key: 'Escape' }); });
    expect(answers).toHaveBeenLastCalledWith(null);
  });

  it.each([['composing', { isComposing: true }], ['Safari, just after composing', { keyCode: 229 }]])(
    'keys of an input method are not answers (%s)', async (_name, extra) => {
      await open(() => promptDialog({ message: 'Ad:', value: 'ğ' }));
      // Cancelled: the browser does not submit the form.
      expect(fireEvent.keyDown(text(), { key: 'Enter', ...extra })).toBe(false);
      await act(async () => { fireEvent.keyDown(text(), { key: 'Escape', ...extra }); });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(fireEvent.keyDown(text(), { key: 'Enter' })).toBe(true);
    });

  it('lets the mouse place the caret in the text, and Tab goes round', async () => {
    await open(() => promptDialog({ message: 'Ad:' }));
    const press = createEvent.mouseDown(text());
    fireEvent(text(), press);
    expect(press.defaultPrevented).toBe(false);
    for (const next of [cancel(), ok(), text()]) {
      fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
      expect(next).toHaveFocus();
    }
    fireEvent.keyDown(text(), { key: 'Tab', shiftKey: true });
    expect(ok()).toHaveFocus();
  });

  it('gives the index of the chosen option; nothing is chosen at first', async () => {
    await open(() => chooseDialog({ message: 'Nereye:', options: ['A', 'B', 'B'] }));
    expect(screen.getByRole('radiogroup')).toHaveAccessibleName('Nereye:');
    const options = screen.getAllByRole<HTMLInputElement>('radio');
    expect(options.map((o) => o.checked)).toEqual([false, false, false]);
    expect(options[0]).toHaveFocus();
    expect(ok()).toBeDisabled();
    await act(async () => { fireEvent.submit(screen.getByRole('dialog')); });
    expect(answers).not.toHaveBeenCalled();
    await click(options[2]);
    expect(options[2]).toHaveFocus();
    // One Tab stop for the list: the chosen option.
    for (const next of [cancel(), ok(), options[2]]) {
      fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
      expect(next).toHaveFocus();
    }
    await click(ok());
    expect(answers.mock.calls).toEqual([[2]]);
  });

  it('is null when the list is cancelled', async () => {
    await open(() => chooseDialog({ message: 'Nereye:', options: ['A'] }));
    await click(cancel());
    expect(answers.mock.calls).toEqual([[null]]);
  });
});
