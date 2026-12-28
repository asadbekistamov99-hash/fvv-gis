import React, { useEffect, useState } from 'react';
import { adminSession } from '../core/authSession';
import { L10n } from '../core/localization';
import { useApp } from '../context/AppContext';
import { UserAccountEntity, isAccountAdmin } from '../types/gis';
import { BrandLogo } from './BrandLogo';
import { ModalSheet } from './CommonComponents';
import { PasswordSignIn } from './PasswordSignIn';

export const AdminLoginModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}> = ({ open, onClose, onSuccess }) => {
  const { state } = useApp();
  const locale = state.locale;
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    if (open) setRefused(false);
  }, [open]);

  const handleSignedIn = (account: UserAccountEntity) => {
    if (isAccountAdmin(account)) {
      onSuccess();
      return;
    }
    void adminSession.signOut();
    setRefused(true);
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
        {refused && (
          <p data-testid="admin_login_error" className="text-xs font-bold text-[var(--error)]">
            {L10n.text(locale, 'adminRoleRequiredMsg')}
          </p>
        )}
        <PasswordSignIn
          locale={locale}
          session={adminSession}
          onSignedIn={handleSignedIn}
          onCancel={onClose}
        />
      </div>
    </ModalSheet>
  );
};
