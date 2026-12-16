import { describe, it, expect } from 'vitest';
import { isResetEligible, resetEmailContent } from './password-reset.js';

describe('password reset eligibility', () => {
  it('sends a link to a verified account with a password', () => {
    expect(isResetEligible({ emailVerified: true, passwordHash: 'hash' })).toBe(true);
  });

  it('sends a link to a verified Google-only account (no password yet)', () => {
    expect(isResetEligible({ emailVerified: true, passwordHash: null })).toBe(true);
  });

  it('does not send to an unverified account or a missing user', () => {
    expect(isResetEligible({ emailVerified: false, passwordHash: 'hash' })).toBe(false);
    expect(isResetEligible({ emailVerified: false, passwordHash: null })).toBe(false);
    expect(isResetEligible(null)).toBe(false);
    expect(isResetEligible(undefined)).toBe(false);
  });
});

describe('password reset email content', () => {
  const url = 'https://systemodel.com/login?reset=' + 'a'.repeat(64);

  it('uses reset wording when a password exists', () => {
    const { subject, html } = resetEmailContent(true, url);
    expect(subject).toBe('Reset your Systemodel password');
    expect(html).toContain('Reset Password');
    expect(html).toContain(url);
  });

  it('uses set-password wording for a Google-only account', () => {
    const { subject, html } = resetEmailContent(false, url);
    expect(subject).toBe('Set a password for your Systemodel account');
    expect(html).toContain('Set Password');
    expect(html).toContain('signs in with Google');
    expect(html).toContain(url);
  });
});
