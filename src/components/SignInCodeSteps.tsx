import React, { useState } from 'react';
import { ArrowLeft, BadgeCheck, KeyRound, ShieldCheck } from 'lucide-react';
import { AuthSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { AppLocale, OtpChallenge, UserAccountEntity } from '../types/gis';

/** The steps after a phone number was accepted: the SMS code, then the authenticator app if required. */
export const SignInCodeSteps: React.FC<{
  locale: AppLocale;
  session: AuthSession;
  challenge: OtpChallenge;
  onCancel: () => void;
  onSignedIn: (account: UserAccountEntity) => void | Promise<void>;
}> = ({ locale, session, challenge, onCancel, onSignedIn }) => {
  const [mfa, setMfa] = useState<{ token: string; secret: string | null } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitCode = async () => {
    if (mfa) {
      await onSignedIn(await session.verifyMfa(mfa.token, code));
      return;
    }
    const result = await session.verifyOtp(challenge.challengeId, code);
    if (result.kind === 'signedIn') {
      await onSignedIn(result.account);
      return;
    }
    const secret = result.setupRequired ? await session.enrollMfa(result.token) : null;
    setMfa({ token: result.token, secret });
    setCode('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError(L10n.text(locale, 'codeFormatMsg'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await submitCode();
    } catch (err) {
      setError(apiErrorText(locale, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="p-2.5 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)]">
          {mfa ? <ShieldCheck className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
        </div>
        <div>
          <h2 className="font-display text-lg font-extrabold text-[var(--ink)]">
            {L10n.text(locale, mfa ? 'mfaTitle' : 'verify')}
          </h2>
          <p className="text-xs font-mono text-[var(--ink-muted)]">{challenge.phone}</p>
        </div>
      </div>

      {!mfa && challenge.devOtp && (
        <div className="rounded-xl bg-[var(--tertiary-container)] text-[var(--on-tertiary-container)] px-3.5 py-2.5 text-xs font-bold flex items-center justify-between">
          <span>{L10n.pick(locale, 'Sinov OTP kodi', 'Тестовый OTP-код', 'Test OTP code')}</span>
          <span className="font-mono text-sm tracking-widest" data-testid="auth_dev_otp_badge">
            {challenge.devOtp}
          </span>
        </div>
      )}

      {mfa?.secret && (
        <div className="rounded-xl bg-[var(--surface-elevated)] border border-[var(--outline)]/50 px-3.5 py-3 space-y-2">
          <p className="text-xs text-[var(--ink)]">{L10n.text(locale, 'mfaSetupHint')}</p>
          <p
            className="font-mono text-sm font-bold break-all select-all text-[var(--ink)]"
            data-testid="auth_mfa_secret"
          >
            {mfa.secret}
          </p>
        </div>
      )}

      <div>
        <label
          htmlFor="sign-in-code"
          className="block text-xs font-semibold text-[var(--ink-muted)] mb-1"
        >
          {L10n.text(locale, mfa ? 'mfaCodeLabel' : 'code')}
        </label>
        <input
          id="sign-in-code"
          key={mfa ? 'mfa' : 'otp'}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.trim())}
          data-testid={mfa ? 'auth_mfa_input' : 'auth_otp_input'}
          className="w-full h-12 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-4 text-base font-mono tracking-[0.25em] text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]"
        />
      </div>

      {error && (
        <p data-testid="auth_error" className="text-xs font-semibold text-[var(--error)]">
          {error}
        </p>
      )}

      <div className="flex gap-2.5">
        <button
          type="button"
          onClick={onCancel}
          className="h-12 px-4 rounded-xl border border-[var(--outline)] text-sm font-semibold text-[var(--ink)] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{L10n.text(locale, 'cancel')}</span>
        </button>
        <button
          type="submit"
          disabled={busy}
          data-testid="auth_verify_otp_button"
          className="flex-1 h-12 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-50"
        >
          <BadgeCheck className="w-4 h-4" />
          <span>{L10n.text(locale, 'verify')}</span>
        </button>
      </div>
    </form>
  );
};
