import React, { useState } from 'react';
import { AuthSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { isStrongPassword } from '../core/password';
import { AppLocale } from '../types/gis';

export const ChangePasswordForm: React.FC<{
  locale: AppLocale;
  session: AuthSession;
  onChanged: () => void;
}> = ({
  locale,
  session,
  onChanged,
}) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrongPassword(next)) {
      setError(L10n.text(locale, 'password_rules'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await session.changePassword(current, next);
      onChanged();
    } catch (err) {
      setError(apiErrorText(locale, err));
    } finally {
      setBusy(false);
    }
  };

  const field = (
    id: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    autoComplete: string
  ) => (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
        {label}
      </label>
      <input
        id={id}
        type="password"
        required
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)]"
      />
    </div>
  );

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {field('current-password', L10n.text(locale, 'currentPassword'), current, setCurrent, 'current-password')}
      {field('new-password', L10n.text(locale, 'newPassword'), next, setNext, 'new-password')}
      <p className="text-xs text-[var(--ink-muted)]">{L10n.text(locale, 'password_rules')}</p>
      {error && (
        <p data-testid="password_error" className="text-xs font-semibold text-[var(--error)]">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        data-testid="password_submit"
        className="w-full h-11 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold cursor-pointer disabled:opacity-50"
      >
        {L10n.text(locale, 'save')}
      </button>
    </form>
  );
};
