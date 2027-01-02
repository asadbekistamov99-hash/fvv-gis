import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { callApi } from '../core/apiClient';
import { adminSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { useApp } from '../context/AppContext';
import { UserAccountEntity, isAccountAdmin } from '../types/gis';
import { BrandLogo } from './BrandLogo';
import { ModalSheet } from './CommonComponents';
import { PasswordSignIn } from './PasswordSignIn';

const INPUT_CLASS =
  'w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]';

export const AdminLoginModal: React.FC<{
  open: boolean;
  initialLogin?: string;
  onClose: () => void;
  onSuccess: () => void;
}> = ({ open, initialLogin = '', onClose, onSuccess }) => {
  const { state } = useApp();
  const locale = state.locale;
  const [refused, setRefused] = useState(false);
  const [bootstrapRequired, setBootstrapRequired] = useState(false);
  const [setupLogin, setSetupLogin] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupName, setSetupName] = useState('Administrator');
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRefused(false);
    setSetupError(null);
    let active = true;
    callApi<{ bootstrap_required?: boolean }>('/public/config')
      .then((cfg) => {
        if (active) setBootstrapRequired(Boolean(cfg.bootstrap_required));
      })
      .catch(() => {
        if (active) setBootstrapRequired(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const handleSignedIn = (account: UserAccountEntity) => {
    if (isAccountAdmin(account)) {
      onSuccess();
      return;
    }
    void adminSession.signOut();
    setRefused(true);
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLogin = setupLogin.trim();
    if (!/^[a-z0-9][a-z0-9._-]{2,39}$/i.test(cleanLogin)) {
      setSetupError(L10n.text(locale, 'loginRules'));
      return;
    }
    if (setupPassword.length < 6 || !/\p{L}/u.test(setupPassword) || !/\d/.test(setupPassword)) {
      setSetupError(
        L10n.pick(
          locale,
          'Parol kamida 6 belgi, harf va raqamdan iborat bo‘lsin (8+ tavsiya etiladi).',
          'Пароль должен содержать минимум 6 символов, букву и цифру (рекомендуется 8+).',
          'Password must be at least 6 characters with a letter and digit (8+ recommended).'
        )
      );
      return;
    }
    setSetupBusy(true);
    setSetupError(null);
    try {
      const account = await adminSession.bootstrapAdmin(cleanLogin, setupPassword, setupName);
      setBootstrapRequired(false);
      setSetupPassword('');
      handleSignedIn(account);
    } catch (err) {
      setSetupError(apiErrorText(locale, err));
    } finally {
      setSetupBusy(false);
    }
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={L10n.text(locale, 'adminLoginTitle')}
      subtitle={L10n.text(locale, 'adminLoginSubtitle')}
      maxWidthClass="max-w-md"
    >
      <div data-testid="admin_login_form" className="space-y-4">
        <div className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--primary-container)]/50 border border-[var(--primary)]/30">
          <BrandLogo size="sm" />
          <p className="text-xs font-semibold text-[var(--on-primary-container)]">
            FVV GIS · {L10n.text(locale, 'adminPanel')}
          </p>
        </div>

        {bootstrapRequired ? (
          <form
            onSubmit={(e) => void handleBootstrapAdmin(e)}
            className="space-y-3"
            data-testid="auth_bootstrap_admin_form"
          >
            <div className="rounded-xl bg-[var(--primary-container)]/50 border border-[var(--primary)]/35 px-3 py-2.5 text-center space-y-1">
              <p className="text-xs font-extrabold text-[var(--ink)]">
                {L10n.pick(
                  locale,
                  'Birinchi administrator sozlamasi',
                  'Первичная настройка администратора',
                  'First-run administrator setup'
                )}
              </p>
              <p className="text-[11px] text-[var(--ink-muted)]">
                {L10n.pick(
                  locale,
                  'O‘zingiz xohlagan login va parolni bir marta o‘rnating. Yaratilgandan keyin bu shakl avtomatik yopiladi.',
                  'Один раз задайте желаемый логин и пароль администратора. После создания форма закроется.',
                  'Set your administrator login and password once. This form locks automatically after creation.'
                )}
              </p>
            </div>

            <div>
              <label htmlFor="setup-admin-name" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                {L10n.text(locale, 'name')}
              </label>
              <input
                id="setup-admin-name"
                type="text"
                value={setupName}
                onChange={(e) => setSetupName(e.target.value)}
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor="setup-admin-login" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                {L10n.text(locale, 'loginName')}
              </label>
              <input
                id="setup-admin-login"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={setupLogin}
                onChange={(e) => setSetupLogin(e.target.value)}
                placeholder="admin"
                data-testid="bootstrap_login_input"
                className={INPUT_CLASS}
                required
              />
            </div>

            <div>
              <label htmlFor="setup-admin-password" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                {L10n.text(locale, 'password')}
              </label>
              <input
                id="setup-admin-password"
                type="password"
                autoComplete="new-password"
                value={setupPassword}
                onChange={(e) => setSetupPassword(e.target.value)}
                placeholder={L10n.text(locale, 'password_rules')}
                data-testid="bootstrap_password_input"
                className={INPUT_CLASS}
                required
              />
            </div>

            {setupError && (
              <p data-testid="bootstrap_error" className="text-xs font-semibold text-[var(--error)]">
                {setupError}
              </p>
            )}

            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] h-12 px-4 rounded-xl border border-[var(--outline)] text-sm font-semibold text-[var(--ink)] inline-flex items-center justify-center cursor-pointer"
              >
                {L10n.text(locale, 'cancel')}
              </button>
              <button
                type="submit"
                disabled={setupBusy}
                data-testid="bootstrap_submit_button"
                className="min-h-[44px] flex-1 h-12 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {L10n.pick(
                    locale,
                    'Yaratish va kirish',
                    'Создать и войти',
                    'Create & sign in'
                  )}
                </span>
              </button>
            </div>
          </form>
        ) : (
          <>
            {refused && (
              <p data-testid="admin_login_error" className="text-xs font-bold text-[var(--error)]">
                {L10n.text(locale, 'adminRoleRequiredMsg')}
              </p>
            )}
            <PasswordSignIn
              locale={locale}
              session={adminSession}
              audience="admin"
              initialLogin={initialLogin}
              onSignedIn={handleSignedIn}
              onCancel={onClose}
            />
          </>
        )}
      </div>
    </ModalSheet>
  );
};
