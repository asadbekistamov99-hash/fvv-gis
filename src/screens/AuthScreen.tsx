import React, { useEffect, useState } from 'react';
import { Map as MapIcon, ShieldCheck, UserRound } from 'lucide-react';
import { callApi } from '../core/apiClient';
import { adminSession, userSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { useApp } from '../context/AppContext';
import { AppRoute, UserAccountEntity, isAccountAdmin, isAccountEmployee } from '../types/gis';
import { BrandLogo } from '../components/BrandLogo';
import { SectionCard } from '../components/CommonComponents';
import { EmployeeApplicationForm } from '../components/EmployeeApplicationForm';
import { GoogleSignIn } from '../components/GoogleSignIn';
import { PasswordSignIn } from '../components/PasswordSignIn';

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
}

export const AuthScreen: React.FC<{
  onAuthenticated: (nextRoute: AppRoute) => void;
  onOpenPublicMap: () => void;
}> = ({ onAuthenticated, onOpenPublicMap }) => {
  const { state, regions, completeSignIn } = useApp();
  const locale = state.locale;

  const [mode, setMode] = useState<'citizen' | 'employee'>('citizen');
  const [applying, setApplying] = useState(false);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [configAttempt, setConfigAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    callApi<PublicConfig>('/public/config')
      .then((loaded) => {
        if (!active) return;
        setConfig(loaded);
        setError(null);
      })
      .catch((err: unknown) => {
        if (active) setError(apiErrorText(locale, err));
      });
    return () => {
      active = false;
    };
  }, [configAttempt, locale]);

  // Test accounts are offered and registered only where the server says it accepts them.
  const acceptsTestAccounts = Boolean(
    config?.synthetic_accounts_enabled && !config.live_intake_enabled
  );

  const handleSignedIn = async (account: UserAccountEntity) => {
    if (isAccountAdmin(account)) {
      // Administrators work in the panel, whose session is not remembered on the device.
      onAuthenticated({ name: 'home' });
      userSession.handOverTo(adminSession);
      return;
    }
    await completeSignIn();
    onAuthenticated(isAccountEmployee(account) ? { name: 'registry' } : { name: 'home' });
  };

  const signInCitizen = async (request: () => Promise<UserAccountEntity>) => {
    setBusy(true);
    setError(null);
    try {
      await handleSignedIn(await request());
    } catch (err) {
      setError(apiErrorText(locale, err));
    } finally {
      setBusy(false);
    }
  };

  const signInTestCitizen = async () => {
    const result = await userSession.signInWithPassword('fuqaro', TEST_PASSWORD);
    if (result.kind !== 'signedIn') throw new Error('The test citizen has no authenticator');
    return result.account;
  };

  const tab = (id: 'citizen' | 'employee', label: string, Icon: typeof UserRound) => (
    <button
      type="button"
      onClick={() => {
        setMode(id);
        setApplying(false);
      }}
      aria-pressed={mode === id}
      data-testid={`auth_mode_${id}`}
      className={`flex-1 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
        mode === id
          ? 'bg-[var(--primary)] text-[var(--on-primary)]'
          : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
      }`}
    >
      <Icon className="w-4 h-4" />
      <span>{label}</span>
    </button>
  );

  return (
    <div className="max-w-md mx-auto p-4 sm:p-6 space-y-4">
      <div className="flex flex-col items-center text-center gap-2 pt-1">
        <BrandLogo size="xl" />
        <div>
          <h1 className="font-display text-xl font-extrabold text-[var(--ink)]">FVV GIS</h1>
          <p className="text-xs text-[var(--ink-muted)]">{L10n.text(locale, 'publicMap')}</p>
        </div>
      </div>

      <div className="flex rounded-2xl bg-[var(--surface)] border border-[var(--outline)]/50 p-1">
        {tab('citizen', L10n.text(locale, 'citizen'), UserRound)}
        {tab('employee', L10n.text(locale, 'employeeTab'), ShieldCheck)}
      </div>

      {mode === 'citizen' ? (
        <SectionCard>
          <div className="space-y-4">
            <p className="text-sm text-center text-[var(--ink-muted)]">
              {L10n.text(locale, 'citizenSignInHint')}
            </p>
            {config?.google_client_id && (
              <GoogleSignIn
                locale={locale}
                clientId={config.google_client_id}
                busy={busy}
                onCredential={(credential) =>
                  void signInCitizen(() => userSession.signInWithGoogle(credential))
                }
              />
            )}
            {config && !config.google_client_id && (
              <p
                data-testid="auth_google_missing"
                className="text-xs font-semibold text-center text-[var(--ink)]"
              >
                {L10n.text(locale, 'googleNotConfiguredMsg')}
              </p>
            )}
            {acceptsTestAccounts && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void signInCitizen(signInTestCitizen)}
                data-testid="demo_login_fuqaro"
                className="w-full h-11 rounded-xl border border-[var(--outline)]/50 bg-[var(--surface-elevated)]/60 text-xs font-bold text-[var(--ink)] cursor-pointer disabled:opacity-50"
              >
                Demo fuqaro
              </button>
            )}
            {error && (
              <div className="text-center space-y-2">
                <p data-testid="auth_error" className="text-xs font-semibold text-[var(--error)]">
                  {error}
                </p>
                {!config && (
                  <button
                    type="button"
                    onClick={() => setConfigAttempt((n) => n + 1)}
                    className="px-4 h-10 rounded-xl border border-[var(--outline)] text-xs font-bold text-[var(--ink)] cursor-pointer"
                  >
                    {L10n.text(locale, 'retry')}
                  </button>
                )}
              </div>
            )}
          </div>
        </SectionCard>
      ) : applying ? (
        <SectionCard title={L10n.text(locale, 'employee')}>
          <EmployeeApplicationForm
            locale={locale}
            regions={regions}
            isSynthetic={acceptsTestAccounts}
            onCancel={() => setApplying(false)}
            onSignedIn={handleSignedIn}
          />
        </SectionCard>
      ) : (
        <SectionCard>
          <div className="space-y-4">
            <PasswordSignIn
              locale={locale}
              session={userSession}
              onSignedIn={handleSignedIn}
              testAccounts={acceptsTestAccounts ? TEST_EMPLOYEES : []}
            />
            <div className="text-center space-y-1.5 pt-1 border-t border-[var(--outline)]/35">
              <p className="text-xs text-[var(--ink-muted)] pt-2">
                {L10n.text(locale, 'forgotPasswordHint')}
              </p>
              <button
                type="button"
                onClick={() => setApplying(true)}
                data-testid="auth_apply_button"
                className="py-1.5 text-xs font-bold text-[var(--primary)] cursor-pointer hover:underline"
              >
                {L10n.text(locale, 'employeeApplyPrompt')}
              </button>
            </div>
          </div>
        </SectionCard>
      )}

      <button
        type="button"
        onClick={onOpenPublicMap}
        data-testid="auth_public_map_button"
        className="w-full h-12 rounded-xl border border-[var(--outline)] bg-[var(--surface)] text-sm font-bold text-[var(--ink)] flex items-center justify-center gap-2 hover:bg-[var(--surface-elevated)] cursor-pointer"
      >
        <MapIcon className="w-4 h-4 text-[var(--primary)]" />
        <span>{L10n.text(locale, 'publicMap')}</span>
      </button>

      <p className="text-center text-xs text-[var(--ink-muted)]">
        {L10n.text(locale, 'independent')}
      </p>
    </div>
  );
};
