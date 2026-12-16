// Password reset / set-password eligibility and email content.
//
// An account created with Google sign-in has no passwordHash. Such an account
// may still ask for a reset link: the link goes to the account's verified
// email, so whoever opens it already controls that mailbox (and could sign in
// with Google anyway). Using the link sets a first password; Google sign-in
// keeps working alongside it.

export interface ResetCandidate {
  emailVerified: boolean;
  passwordHash: string | null;
}

/** Whether /forgot-password should send a link to this account. */
export function isResetEligible(user: ResetCandidate | null | undefined): user is ResetCandidate {
  return !!user && user.emailVerified;
}

/** Subject and HTML for the reset email; wording depends on whether a password exists yet. */
export function resetEmailContent(hasPassword: boolean, resetUrl: string): { subject: string; html: string } {
  const subject = hasPassword ? 'Reset your Systemodel password' : 'Set a password for your Systemodel account';
  const heading = hasPassword ? 'Password Reset' : 'Set a Password';
  const intro = hasPassword
    ? 'Click the button below to reset your password:'
    : 'Your account signs in with Google. Click the button below to also set a password, so you can sign in with your email and password:';
  const button = hasPassword ? 'Reset Password' : 'Set Password';
  const html = `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 32px;">
          <h2 style="color: #569cd6;">${heading}</h2>
          <p>${intro}</p>
          <a href="${resetUrl}" style="display: inline-block; background: #0e639c; color: #fff; padding: 12px 24px; border-radius: 4px; text-decoration: none; font-weight: bold;">
            ${button}
          </a>
          <p style="color: #888; font-size: 13px; margin-top: 24px;">
            Or copy this link: <br/>${resetUrl}
          </p>
          <p style="color: #888; font-size: 12px;">This link expires in 1 hour. If you didn't request this, ignore this email.</p>
        </div>
      `;
  return { subject, html };
}
