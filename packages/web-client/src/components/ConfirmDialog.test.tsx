import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

import { confirmDialog, ConfirmDialogHost } from './ConfirmDialog';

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
