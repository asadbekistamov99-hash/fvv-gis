import React, { useEffect, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { adminSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { useApp } from '../context/AppContext';
import { OtpChallenge, UserAccountEntity, isAccountAdmin } from '../types/gis';
import { BrandLogo } from './BrandLogo';
import { ModalSheet } from './CommonComponents';
import { SignInCodeSteps } from './SignInCodeSteps';

export const AdminLoginModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}> = ({ open, onClose, onSuccess }) => {
  const { state } = useApp();
  const locale = state.locale;

  const [phone, setPhone] = useState('+998');
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPhone('+998');
    setChallenge(null);
    const t = window.setTimeout(() => phoneInputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setChallenge(await adminSession.requestLoginOtp(phone.trim()));
    } catch (err) {
      setError(apiErrorText(locale, err));
    } finally {
      setBusy(false);
    }
  };

  const handleSignedIn = (account: UserAccountEntity) => {
    if (isAccountAdmin(account)) {
      onSuccess();
      return;
    }
    void adminSession.signOut();
    setChallenge(null);
    setError(L10n.text(locale, 'adminRoleRequiredMsg'));
  };

  return (
    <ModalSheet
      open={open}
      onClose={onClose}
      title={L10n.text(locale, 'adminLoginTitle')}
      subtitle={L10n.text(locale, 'adminLoginSubtitle')}
      maxWidthClass="max-w-md"
    >
      {challenge ? (
        <SignInCodeSteps
          locale={locale}
          session={adminSession}
          challenge={challenge}
          onCancel={() => setChallenge(null)}
          onSignedIn={handleSignedIn}
        />
      ) : (
        <form onSubmit={handleSubmit} data-testid="admin_login_form" className="space-y-4">
          <div className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--primary-container)]/50 border border-[var(--primary)]/30">
            <BrandLogo size="sm" />
            <p className="text-xs font-semibold text-[var(--on-primary-container)]">
              FVV GIS · {L10n.text(locale, 'adminPanel')}
            </p>
          </div>

          <div>
            <label
              htmlFor="admin-login-phone"
              className="block text-xs font-semibold text-[var(--ink-muted)] mb-1"
            >
              {L10n.text(locale, 'phone')}
            </label>
            <input
              id="admin-login-phone"
              ref={phoneInputRef}
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              data-testid="admin_login_phone"
              className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]"
            />
          </div>

          {error && (
            <p data-testid="admin_login_error" className="text-xs font-bold text-[var(--error)]">
              {error}
            </p>
          )}

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl border border-[var(--outline)] text-xs font-bold text-[var(--ink)] hover:bg-[var(--surface-elevated)] cursor-pointer"
            >
              {L10n.text(locale, 'cancel')}
            </button>
            <button
              type="submit"
              disabled={busy}
              data-testid="admin_login_submit"
              className="flex-[1.3] h-11 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 hover:opacity-95 cursor-pointer disabled:opacity-50"
            >
              <KeyRound className="w-4 h-4" />
              <span>{L10n.text(locale, 'continue')}</span>
            </button>
          </div>
        </form>
      )}
    </ModalSheet>
  );
};
