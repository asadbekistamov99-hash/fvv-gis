import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BadgeCheck, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { ApiError } from '../core/apiClient';
import { AuthSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { AppLocale, UserAccountEntity } from '../types/gis';

const INPUT_CLASS =
  'w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]';
const PRIMARY_CLASS =
  'flex-1 min-h-[44px] h-11 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-50 whitespace-nowrap';
const SECONDARY_CLASS =
  'min-h-[44px] h-11 px-4 rounded-xl border border-[var(--outline)] text-sm font-semibold text-[var(--ink)] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap';

/** Login and password, then the authenticator code where the server asks for it. */
export const PasswordSignIn: React.FC<{
  locale: AppLocale;
  session: AuthSession;
  onSignedIn: (account: UserAccountEntity) => void | Promise<void>;
  onCancel?: () => void;
  /** Login portal audience sent to the server. */
  audience?: 'employee' | 'admin';
  /** Optional pre-filled login name (e.g. when redirected to Admin modal). */
  initialLogin?: string;
  /** Called when an administrator tries signing in on the employee tab. */
  onAdminRedirect?: (login: string) => void;
  /** Test accounts offered for one-tap entry; empty on a real server. */
  testAccounts?: { login: string; password: string; label: string }[];
}> = ({
  locale,
  session,
  onSignedIn,
  onCancel,
  audience,
  initialLogin = '',
  onAdminRedirect,
  testAccounts = [],
}) => {
  const [login, setLogin] = useState(initialLogin);
  const [password, setPassword] = useState('');
  const [mfa, setMfa] = useState<{ token: string; secret: string | null } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialLogin) {
      setLogin(initialLogin);
      window.setTimeout(() => passwordInputRef.current?.focus(), 0);
    }
  }, [initialLogin]);

  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setErrorCode(null);
    try {
      await step();
    } catch (err) {
      setErrorCode(err instanceof ApiError ? err.code : null);
      setError(apiErrorText(locale, err));
    } finally {
      setBusy(false);
    }
  };

  const signIn = (withLogin: string, withPassword: string) =>
    run(async () => {
      const result = await session.signInWithPassword(withLogin, withPassword, audience);
      if (result.kind === 'signedIn') {
        await onSignedIn(result.account);
        return;
      }
      const secret = result.setupRequired ? await session.enrollMfa(result.token) : null;
      setCode('');
      setMfa({ token: result.token, secret });
    });

  if (mfa) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^\d{6}$/.test(code)) {
            setError(L10n.text(locale, 'codeFormatMsg'));
            return;
          }
          void run(async () => onSignedIn(await session.verifyMfa(mfa.token, code)));
        }}
        className="space-y-4"
      >
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)]">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-extrabold text-[var(--ink)]">
              {L10n.text(locale, 'mfaTitle')}
            </h2>
            <p className="text-xs font-mono text-[var(--ink-muted)]">{login}</p>
          </div>
        </div>

        {mfa.secret && (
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
            {L10n.text(locale, 'mfaCodeLabel')}
          </label>
          <input
            id="sign-in-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.trim())}
            data-testid="auth_mfa_input"
            className="w-full h-12 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-4 text-base font-mono tracking-[0.25em] text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]"
          />
        </div>

        {error && <SignInError text={error} />}

        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={() => {
              setMfa(null);
              setError(null);
              setErrorCode(null);
            }}
            className={SECONDARY_CLASS}
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{L10n.text(locale, 'cancel')}</span>
          </button>
          <button
            type="submit"
            disabled={busy}
            data-testid="auth_mfa_submit"
            className={PRIMARY_CLASS}
          >
            <BadgeCheck className="w-4 h-4" />
            <span>{L10n.text(locale, 'verify')}</span>
          </button>
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!login.trim() || !password) {
          setErrorCode(null);
          setError(L10n.text(locale, 'loginRequiredMsg'));
          return;
        }
        void signIn(login, password);
      }}
      className="space-y-3"
    >
      {testAccounts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {testAccounts.map((account) => (
            <button
              key={account.login}
              type="button"
              disabled={busy}
              onClick={() => {
                setLogin(account.login);
                setPassword(account.password);
                void signIn(account.login, account.password);
              }}
              data-testid={`demo_login_${account.login}`}
              className="px-3 py-2 rounded-xl text-xs font-bold border bg-[var(--surface-elevated)]/60 text-[var(--ink)] border-[var(--outline)]/50 cursor-pointer disabled:opacity-50"
            >
              {account.label}
            </button>
          ))}
        </div>
      )}

      <div>
        <label
          htmlFor={`sign-in-login-${audience ?? 'default'}`}
          className="block text-xs font-semibold text-[var(--ink-muted)] mb-1"
        >
          {L10n.text(locale, 'loginName')}
        </label>
        <input
          id={`sign-in-login-${audience ?? 'default'}`}
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={login}
          onChange={(e) => setLogin(e.target.value)}
          data-testid="auth_login_input"
          className={INPUT_CLASS}
        />
      </div>

      <div>
        <label
          htmlFor={`sign-in-password-${audience ?? 'default'}`}
          className="block text-xs font-semibold text-[var(--ink-muted)] mb-1"
        >
          {L10n.text(locale, 'password')}
        </label>
        <input
          ref={passwordInputRef}
          id={`sign-in-password-${audience ?? 'default'}`}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          data-testid="auth_password_input"
          className={INPUT_CLASS}
        />
      </div>

      {error && (
        <div className="space-y-2">
          <SignInError text={error} />
          {errorCode === 'ADMIN_USE_DEDICATED_LOGIN' && onAdminRedirect && (
            <button
              type="button"
              onClick={() => onAdminRedirect(login.trim())}
              data-testid="auth_error_open_admin"
              className="min-h-[44px] w-full rounded-xl border border-[var(--primary)]/50 bg-[var(--primary-container)]/40 text-xs font-bold text-[var(--primary)] inline-flex items-center justify-center gap-1.5 hover:bg-[var(--primary-container)]/70 cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>{L10n.text(locale, 'openAdminPanelNow')}</span>
            </button>
          )}
        </div>
      )}

      <div className="flex gap-2.5">
        {onCancel && (
          <button type="button" onClick={onCancel} className={SECONDARY_CLASS}>
            {L10n.text(locale, 'cancel')}
          </button>
        )}
        <button
          type="submit"
          disabled={busy}
          data-testid="auth_password_submit"
          className={PRIMARY_CLASS}
        >
          <KeyRound className="w-4 h-4 shrink-0" />
          <span>{L10n.text(locale, 'login')}</span>
        </button>
      </div>
    </form>
  );
};

const SignInError: React.FC<{ text: string }> = ({ text }) => (
  <p data-testid="auth_error" className="text-xs font-semibold text-[var(--error)]">
    {text}
  </p>
);
