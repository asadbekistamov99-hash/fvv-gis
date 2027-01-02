import React, { useEffect, useState } from 'react';
import { Lock, Map as MapIcon, ShieldCheck } from 'lucide-react';
import { callApi } from '../core/apiClient';
import { userSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { useApp } from '../context/AppContext';
import { AppRoute, UserAccountEntity, isAccountAdmin, isAccountEmployee } from '../types/gis';
import { BrandLogo } from '../components/BrandLogo';
import { SectionCard } from '../components/CommonComponents';
import { GoogleSignIn } from '../components/GoogleSignIn';
import { PasswordSignIn } from '../components/PasswordSignIn';
import { PWAInstallButton } from '../components/PWAInstallButton';

/** Accounts that only a development server has (`seed-demo`), so the password is no secret. */
const TEST_PASSWORD = 'Demo2026x';
const TEST_EMPLOYEES = [
  { login: 'xodim-a', password: TEST_PASSWORD, label: 'Demo xodim' },
  { login: 'rahbar', password: TEST_PASSWORD, label: 'Demo rahbar' },
];

interface PublicConfig {
  synthetic_accounts_enabled: boolean;
  live_intake_enabled: boolean;
  google_client_id: string | null;
  bootstrap_required?: boolean;
}

export const AuthScreen: React.FC<{
  onAuthenticated: (nextRoute: AppRoute) => void;
  onOpenPublicMap: () => void;
  onOpenAdminLogin: (prefillLogin?: string) => void;
}> = ({ onAuthenticated, onOpenPublicMap, onOpenAdminLogin }) => {
  const { state, completeSignIn } = useApp();
  const locale = state.locale;

  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [configAttempt, setConfigAttempt] = useState(0);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let retryTimer: number | undefined;
    const loadConfig = (attempt: number) => {
      callApi<PublicConfig>('/public/config')
        .then((loaded) => {
          if (!active) return;
          setConfig(loaded);
          setError(null);
        })
        .catch((err: unknown) => {
          if (!active) return;
          setError(apiErrorText(locale, err));
          if (attempt < 2) {
            retryTimer = window.setTimeout(() => loadConfig(attempt + 1), 1500);
          }
        });
    };
    loadConfig(0);
    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [configAttempt, locale]);

  // Test accounts are offered and registered only where the server says it accepts them.
  const acceptsTestAccounts = Boolean(
    config?.synthetic_accounts_enabled && !config.live_intake_enabled
  );

  const handleSignedIn = async (account: UserAccountEntity) => {
    if (isAccountAdmin(account)) {
      onAuthenticated({ name: 'home' });
      return;
    }
    await completeSignIn();
    onAuthenticated(isAccountEmployee(account) ? { name: 'registry' } : { name: 'home' });
  };

  const handleGoogleCredential = async (credential: string) => {
    setGoogleBusy(true);
    setError(null);
    try {
      await handleSignedIn(await userSession.signInWithGoogle(credential));
    } catch (err) {
      setError(apiErrorText(locale, err));
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto w-full p-3.5 sm:p-5 space-y-3">
      <div className="flex items-center justify-center gap-3 pt-0.5">
        <BrandLogo size="lg" />
        <div className="text-left">
          <h1 className="font-display text-lg font-extrabold text-[var(--ink)] leading-tight">
            FVV GIS
          </h1>
          <p className="text-xs text-[var(--ink-muted)] inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
            <span>{L10n.text(locale, 'employeeSignInTab')}</span>
          </p>
        </div>
      </div>

      <SectionCard>
        <div className="space-y-3">
          <p className="text-xs text-center text-[var(--ink-muted)]">
            {L10n.text(locale, 'employeeSignInAssignedHint')}
          </p>
          {!config && error && (
            <div className="rounded-xl bg-[var(--error-container)]/60 border border-[var(--error)]/30 px-3 py-2 text-center space-y-1.5">
              <p data-testid="auth_backend_notice" className="text-xs font-semibold text-[var(--on-error-container)]">
                {error}
              </p>
              <button
                type="button"
                onClick={() => setConfigAttempt((n) => n + 1)}
                className="text-xs font-bold text-[var(--primary)] underline cursor-pointer"
              >
                {L10n.text(locale, 'retry')}
              </button>
            </div>
          )}

          <PasswordSignIn
            locale={locale}
            session={userSession}
            audience="employee"
            onSignedIn={handleSignedIn}
            onAdminRedirect={(typedLogin) => onOpenAdminLogin(typedLogin)}
            testAccounts={acceptsTestAccounts ? TEST_EMPLOYEES : []}
          />

          <div className="flex items-center gap-3 pt-1">
            <div className="h-px flex-1 bg-[var(--outline)]/40" />
            <span className="text-[11px] font-semibold text-[var(--ink-muted)] uppercase">
              {L10n.text(locale, 'orDivider')}
            </span>
            <div className="h-px flex-1 bg-[var(--outline)]/40" />
          </div>

          {config?.google_client_id && (
            <GoogleSignIn
              locale={locale}
              clientId={config.google_client_id}
              busy={googleBusy}
              onCredential={(credential) => void handleGoogleCredential(credential)}
            />
          )}
          {config && !config.google_client_id && (
            <p
              data-testid="auth_google_missing"
              className="text-xs font-semibold text-center text-[var(--ink-muted)]"
            >
              {L10n.text(locale, 'googleNotConfiguredMsg')}
            </p>
          )}
          {config && error && (
            <p data-testid="auth_error" className="text-xs font-semibold text-center text-[var(--error)]">
              {error}
            </p>
          )}

          <div className="text-center space-y-0.5 pt-2 border-t border-[var(--outline)]/35">
            <p className="text-[11px] font-medium text-[var(--ink-muted)]">
              {L10n.text(locale, 'employeeAssignedOnlyHint')}
            </p>
            <p className="text-[11px] text-[var(--ink-muted)]">
              {L10n.text(locale, 'forgotPasswordHint')}
            </p>
          </div>
        </div>
      </SectionCard>

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={onOpenPublicMap}
          data-testid="auth_public_map_button"
          className="min-h-[44px] h-11 rounded-xl border border-[var(--outline)] bg-[var(--surface)] px-3 text-xs sm:text-sm font-bold text-[var(--ink)] flex items-center justify-center gap-1.5 hover:bg-[var(--surface-elevated)] cursor-pointer whitespace-nowrap"
        >
          <MapIcon className="w-4 h-4 text-[var(--primary)] shrink-0" />
          <span>{L10n.text(locale, 'publicMap')}</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenAdminLogin()}
          data-testid="auth_admin_button"
          className="min-h-[44px] h-11 rounded-xl border border-[var(--primary)]/50 bg-[var(--surface)] px-3 text-xs sm:text-sm font-bold text-[var(--ink)] flex items-center justify-center gap-1.5 hover:bg-[var(--surface-elevated)] cursor-pointer whitespace-nowrap"
        >
          <Lock className="w-4 h-4 text-[var(--primary)] shrink-0" />
          <span>{L10n.text(locale, 'adminPanelButton')}</span>
        </button>
      </div>

      <PWAInstallButton locale={locale} />

      <p className="text-center text-[11px] text-[var(--ink-muted)]">
        {L10n.text(locale, 'independent')}
      </p>
    </div>
  );
};
