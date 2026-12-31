import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { create } from 'zustand';
import { useTheme } from '../store/theme.js';

/**
 * In-app replacement for the browser's `confirm()`, which embedded browsers do
 * not show. `if (!(await confirmDialog({ message }))) return;`
 *
 * Unlike `confirm()` it does not stop the page: read state that can change
 * while the question is open (e.g. editor text) after the await, through a ref.
 */
export interface ConfirmRequest {
  message: string;
  /** The action deletes something or takes access away: Cancel gets the first focus. */
  danger?: boolean;
}

interface OpenRequest extends ConfirmRequest { resolve: (yes: boolean) => void; opener: HTMLElement | null }

const useOpenRequest = create<{ request: OpenRequest | null }>(() => ({ request: null }));
let hostMounted = false;
/** Last focused button: a menu item that is not focusable has already taken the focus off it. */
let lastButton: HTMLElement | null = null;

export function confirmDialog({ message, danger }: ConfirmRequest): Promise<boolean> {
  if (!hostMounted) {
    console.error('confirmDialog: ConfirmDialogHost is not mounted');
    return Promise.resolve(false);
  }
  // One question at a time: a repeated click must not start the action twice.
  if (useOpenRequest.getState().request) return Promise.resolve(false);
  const active = document.activeElement;
  const opener = active instanceof HTMLElement && active !== document.body ? active : lastButton;
  return new Promise((resolve) => useOpenRequest.setState({ request: { message, danger, resolve, opener } }));
}

function answer(yes: boolean) {
  const { request } = useOpenRequest.getState();
  if (!request) return;
  useOpenRequest.setState({ request: null });
  request.resolve(yes);
}

/** Mounted once, inside the router: leaving the page answers an open question with "no". */
export function ConfirmDialogHost() {
  const request = useOpenRequest((s) => s.request);
  const location = useLocation();

  useLayoutEffect(() => () => answer(false), [location]);

  useEffect(() => {
    hostMounted = true;
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLButtonElement && !e.target.closest('[role="alertdialog"]')) lastButton = e.target;
    };
    document.addEventListener('focusin', onFocus);
    return () => {
      hostMounted = false;
      lastButton = null;
      document.removeEventListener('focusin', onFocus);
    };
  }, []);

  return request ? <ConfirmDialog request={request} /> : null;
}

function ConfirmDialog({ request }: { request: OpenRequest }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const first = request.danger ? cancelRef.current : okRef.current;
    first?.focus();

    // Capture on window: the page's and an open dialog's own key handlers must not see these keys.
    const onKey = (e: KeyboardEvent) => {
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        answer(false);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        (document.activeElement === cancelRef.current ? okRef : cancelRef).current?.focus();
      } else if (e.key === 'Enter' && e.repeat) {
        // The Enter that opened the question, still held down, is not an answer.
        e.preventDefault();
      }
    };
    // The editor takes the focus back when its context menu closes.
    const onFocus = (e: FocusEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) first?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocus);
      if (request.opener?.isConnected) request.opener.focus();
    };
  }, [request]);

  // The second click of a double click on the button that opened the question is not an answer.
  const onClick = (yes: boolean) => (e: React.MouseEvent) => { if (e.detail <= 1) answer(yes); };

  const button: React.CSSProperties = { borderRadius: 4, padding: '8px 16px', minWidth: 80, minHeight: 36, fontSize: 12, cursor: 'pointer' };

  return (
    <div
      onMouseDown={(e) => {
        e.preventDefault(); // else the press moves the focus to the page body, after we have placed it
        if (e.target === e.currentTarget && e.detail <= 1) answer(false);
      }}
      style={{ position: 'fixed', inset: 0, zIndex: 10001, background: t.bgOverlay, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <div
        ref={boxRef}
        role="alertdialog"
        aria-modal="true"
        aria-label={tr('common.confirm_title')}
        aria-describedby="confirm-dialog-message"
        style={{ width: 420, maxWidth: '90vw', maxHeight: '80vh', overflowY: 'auto', boxSizing: 'border-box', background: t.bgSecondary, border: `1px solid ${t.border}`, borderRadius: 6, boxShadow: t.shadow, padding: 20 }}
      >
        <div id="confirm-dialog-message" style={{ color: t.text, fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
          {request.message}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 20 }}>
          <button ref={cancelRef} type="button" onClick={onClick(false)} style={{ ...button, background: t.btnBg, color: t.text, border: `1px solid ${t.btnBorder}` }}>
            {tr('common.cancel')}
          </button>
          <button ref={okRef} type="button" onClick={onClick(true)} style={{ ...button, background: request.danger ? t.error : t.accent, color: '#fff', border: '1px solid transparent' }}>
            {tr('common.ok')}
          </button>
        </div>
      </div>
    </div>
  );
}
