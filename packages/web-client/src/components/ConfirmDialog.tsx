import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { create } from 'zustand';
import { useTheme } from '../store/theme.js';

/**
 * In-app replacements for the browser's `confirm()` and `prompt()`, which
 * embedded browsers do not show:
 *   if (!(await confirmDialog({ message }))) return;
 *   const name = await promptDialog({ message, value }); // null: cancelled
 *   const index = await chooseDialog({ message, options }); // null: cancelled
 *
 * Unlike the browser's they do not stop the page: read state that can change
 * while the question is open (e.g. editor text) after the await, through a ref.
 */
interface Question {
  message: string;
  /** The action deletes something or takes access away: Cancel gets the first focus. */
  danger?: boolean;
  /** Ask for a text, starting from this one. */
  value?: string;
  /** Ask for one of these. */
  options?: string[];
}

/** The text, the chosen option's index as text, or '' for a plain "yes"; null is Cancel. */
type Answer = string | null;
interface OpenRequest extends Question { resolve: (answer: Answer) => void; opener: HTMLElement | null }

const useOpenRequest = create<{ request: OpenRequest | null }>(() => ({ request: null }));
let hostMounted = false;
/** Last focused button: a menu item that is not focusable has already taken the focus off it. */
let lastButton: HTMLElement | null = null;
/** A press this soon after the answer, counted by the browser as a double click, was meant for the closed dialog. */
const DOUBLE_CLICK_MS = 500;
let answeredAt = -Infinity;

function ask(question: Question): Promise<Answer> {
  if (!hostMounted) {
    console.error('confirmDialog: ConfirmDialogHost is not mounted');
    return Promise.resolve(null);
  }
  // One question at a time: a repeated click must not start the action twice.
  if (useOpenRequest.getState().request) return Promise.resolve(null);
  const active = document.activeElement;
  const opener = active instanceof HTMLElement && active !== document.body ? active : lastButton;
  return new Promise((resolve) => useOpenRequest.setState({ request: { ...question, resolve, opener } }));
}

function answer(value: Answer) {
  const { request } = useOpenRequest.getState();
  if (!request) return;
  useOpenRequest.setState({ request: null });
  answeredAt = performance.now();
  request.resolve(value);
}

export async function confirmDialog(question: { message: string; danger?: boolean }): Promise<boolean> {
  return (await ask(question)) !== null;
}

/** The text as typed, not trimmed (like `prompt()`), or null. */
export function promptDialog({ message, value = '' }: { message: string; value?: string }): Promise<string | null> {
  return ask({ message, value });
}

/** Index of the chosen option, or null. */
export async function chooseDialog(question: { message: string; options: string[] }): Promise<number | null> {
  const chosen = await ask(question);
  return chosen === null ? null : Number(chosen);
}

/** Mounted once, inside the router: leaving the page cancels an open question. */
export function ConfirmDialogHost() {
  const request = useOpenRequest((s) => s.request);
  const location = useLocation();

  useLayoutEffect(() => () => answer(null), [location]);

  useEffect(() => {
    hostMounted = true;
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLButtonElement && !e.target.closest('[aria-modal="true"]')) lastButton = e.target;
    };
    const onSecondClick = (e: MouseEvent) => {
      if (e.detail < 2 || performance.now() - answeredAt > DOUBLE_CLICK_MS) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    document.addEventListener('focusin', onFocus);
    window.addEventListener('mousedown', onSecondClick, true);
    window.addEventListener('click', onSecondClick, true);
    return () => {
      hostMounted = false;
      lastButton = null;
      document.removeEventListener('focusin', onFocus);
      window.removeEventListener('mousedown', onSecondClick, true);
      window.removeEventListener('click', onSecondClick, true);
    };
  }, []);

  return request ? <ConfirmDialog request={request} /> : null;
}

/** What Tab visits: a radio group is one stop, its checked option or else the first. */
function tabStops(box: HTMLElement): HTMLElement[] {
  const radios = [...box.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  const radio = radios.find((r) => r.checked) ?? radios[0];
  return [...box.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')]
    .filter((el) => !el.disabled && (el.type !== 'radio' || el === radio));
}

function ConfirmDialog({ request }: { request: OpenRequest }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const isText = request.value !== undefined;
  const isQuestion = !isText && !request.options;
  const [value, setValue] = useState(request.value ?? '');
  const boxRef = useRef<HTMLFormElement>(null);

  useLayoutEffect(() => {
    const box = boxRef.current!;
    const [first, second] = tabStops(box);
    // Buttons are Cancel, OK; a text box or a list comes before them.
    const start = isQuestion && !request.danger ? second : first;
    start.focus();
    if (isText) (start as HTMLInputElement).select();

    // Capture on window: the page's and an open dialog's own key handlers must not see these keys.
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      // Keys of an input method composing a letter are its own; its Enter must not submit (229: Safari).
      if (e.isComposing || e.keyCode === 229) {
        if (e.key === 'Enter') e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        answer(null);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        const stops = tabStops(box);
        const at = stops.indexOf(document.activeElement as HTMLElement);
        stops[(at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
      } else if (e.key === 'Enter' && e.repeat) {
        // The Enter that opened the question, still held down, is not an answer.
        e.preventDefault();
      }
    };
    // The editor takes the focus back when its context menu closes.
    const onFocus = (e: FocusEvent) => {
      if (!box.contains(e.target as Node)) start.focus();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocus);
      if (request.opener?.isConnected) request.opener.focus();
    };
  }, [request, isText, isQuestion]);

  // The second click of the double click on the button that opened the question is not an answer.
  const ignoreDoubleClick = (e: React.MouseEvent) => { if (e.detail > 1) e.preventDefault(); };

  const button: React.CSSProperties = { borderRadius: 4, padding: '8px 16px', minWidth: 80, minHeight: 36, fontSize: 12, cursor: 'pointer' };
  const incomplete = !!request.options && !value;

  return (
    <div
      onMouseDown={(e) => {
        // Else the press moves the focus to the page body, after we have placed it.
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
        if (e.target === e.currentTarget && e.detail <= 1) answer(null);
      }}
      style={{ position: 'fixed', inset: 0, zIndex: 10001, background: t.bgOverlay, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <form
        ref={boxRef}
        role={isQuestion ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-label={isQuestion ? tr('common.confirm_title') : undefined}
        aria-labelledby={isQuestion ? undefined : 'confirm-dialog-message'}
        aria-describedby={isQuestion ? 'confirm-dialog-message' : undefined}
        onSubmit={(e) => { e.preventDefault(); if (!incomplete) answer(value); }}
        style={{ width: 420, maxWidth: '90vw', maxHeight: '80vh', overflowY: 'auto', boxSizing: 'border-box', background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6, boxShadow: t.shadow, padding: 20 }}
      >
        <div id="confirm-dialog-message" style={{ color: t.text, fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
          {request.message}
        </div>
        {isText && (
          <input
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-labelledby="confirm-dialog-message"
            autoComplete="off"
            spellCheck={false}
            style={{ width: '100%', boxSizing: 'border-box', marginTop: 12, background: t.bgInput, border: `1px solid ${t.border}`, borderRadius: 4, padding: '8px', color: t.text, fontSize: 13 }}
          />
        )}
        {request.options && (
          <div role="radiogroup" aria-labelledby="confirm-dialog-message" style={{ marginTop: 12, maxHeight: '45vh', overflowY: 'auto', background: t.bgInput, border: `1px solid ${t.border}`, borderRadius: 4 }}>
            {request.options.map((option, i) => (
              <label key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', cursor: 'pointer', color: t.text, fontSize: 13, background: value === String(i) ? t.bgSelected : 'transparent' }}>
                <input
                  type="radio"
                  name="confirm-dialog-option"
                  checked={value === String(i)}
                  onChange={(e) => { setValue(String(i)); e.target.focus(); }}
                  style={{ flexShrink: 0, margin: 0 }}
                />
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{option}</span>
              </label>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 20 }}>
          <button type="button" onClick={(e) => { if (e.detail <= 1) answer(null); }} style={{ ...button, background: t.btnBg, color: t.text, border: `1px solid ${t.btnBorder}` }}>
            {tr('common.cancel')}
          </button>
          <button
            type="submit"
            disabled={incomplete}
            onClick={ignoreDoubleClick}
            style={{ ...button, border: '1px solid transparent', ...(incomplete ? { background: t.btnDisabled, color: t.textMuted, cursor: 'default' } : { background: request.danger ? t.error : t.accent, color: '#fff' }) }}
          >
            {tr('common.ok')}
          </button>
        </div>
      </form>
    </div>
  );
}
