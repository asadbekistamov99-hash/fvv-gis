import React, { useEffect, useState } from 'react';
import { ArrowLeft, Send } from 'lucide-react';
import { callApi } from '../core/apiClient';
import { userSession } from '../core/authSession';
import { localizedRegionName } from '../core/geoUtils';
import { L10n, apiErrorText } from '../core/localization';
import { isStrongPassword } from '../core/password';
import { AppLocale, RegionEntity, UserAccountEntity } from '../types/gis';

const FIELD_CLASS =
  'w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]';

/** The employee picks a login and password; an administrator decides on the application. */
export const EmployeeApplicationForm: React.FC<{
  locale: AppLocale;
  regions: RegionEntity[];
  isSynthetic: boolean;
  onCancel: () => void;
  onSignedIn: (account: UserAccountEntity) => void | Promise<void>;
}> = ({ locale, regions, isSynthetic, onCancel, onSignedIn }) => {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [organizations, setOrganizations] = useState<{ id: string; name: string }[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [regionId, setRegionId] = useState(regions[0]?.id ?? 'UZ-TK');
  const [department, setDepartment] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    callApi<{ items: { id: string; name: string }[] }>('/public/registration/organizations')
      .then(({ items }) => {
        if (!active) return;
        setOrganizations(items);
        setOrganizationId(items[0]?.id ?? '');
      })
      .catch(() => undefined); // Submitting the form reports an unreachable server.
    return () => {
      active = false;
    };
  }, []);

  const problem = (): string | null => {
    if (!/^[a-z0-9][a-z0-9._-]{2,39}$/i.test(login.trim())) return L10n.text(locale, 'loginRules');
    if (!isStrongPassword(password)) return L10n.text(locale, 'password_rules');
    if (fullName.trim().length < 2) {
      return L10n.pick(
        locale,
        'To‘liq ism kamida 2 ta belgidan iborat bo‘lishi kerak.',
        'Полное имя должно содержать минимум 2 символа.',
        'Full name must be at least 2 characters.'
      );
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = problem();
    setError(found);
    if (found) return;
    setBusy(true);
    try {
      await onSignedIn(
        await userSession.applyAsEmployee({
          login: login.trim(),
          password,
          fullName: fullName.trim(),
          phone: phone.trim(),
          organizationId: organizationId || null,
          organizationName: organizationName.trim(),
          regionId,
          department: department.trim(),
          verificationReference: reference.trim(),
          isSynthetic,
        })
      );
    } catch (err) {
      setError(apiErrorText(locale, err));
    } finally {
      setBusy(false);
    }
  };

  const input = (
    name: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    props: React.InputHTMLAttributes<HTMLInputElement> = {}
  ) => (
    <div>
      <label
        htmlFor={`apply-${name}`}
        className="block text-xs font-semibold text-[var(--ink-muted)] mb-1"
      >
        {label}
      </label>
      <input
        id={`apply-${name}`}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        data-testid={`apply_${name}_input`}
        className={FIELD_CLASS}
        {...props}
      />
    </div>
  );

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
      <p className="text-xs text-[var(--ink-muted)]">{L10n.text(locale, 'employeeApplyHint')}</p>

      {input('login', L10n.text(locale, 'loginName'), login, setLogin, {
        autoComplete: 'username',
        autoCapitalize: 'none',
        spellCheck: false,
        placeholder: 'a.karimov',
      })}
      {input('password', L10n.text(locale, 'password'), password, setPassword, {
        type: 'password',
        autoComplete: 'new-password',
        placeholder: L10n.text(locale, 'password_rules'),
      })}
      {input('fullname', L10n.text(locale, 'name'), fullName, setFullName, { autoComplete: 'name' })}
      {input('phone', L10n.text(locale, 'contactPhoneOptional'), phone, setPhone, {
        type: 'tel',
        autoComplete: 'tel',
        placeholder: '+998901234567',
      })}

      {organizations.length > 0 ? (
        <div>
          <label
            htmlFor="apply-organization"
            className="block text-xs font-semibold text-[var(--ink-muted)] mb-1"
          >
            {L10n.text(locale, 'organization')}
          </label>
          <select
            id="apply-organization"
            value={organizationId}
            onChange={(e) => setOrganizationId(e.target.value)}
            className={FIELD_CLASS}
          >
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        input('organization', L10n.text(locale, 'organization'), organizationName, setOrganizationName, {
          required: true,
        })
      )}

      <div>
        <label
          htmlFor="apply-region"
          className="block text-xs font-semibold text-[var(--ink-muted)] mb-1"
        >
          {L10n.text(locale, 'region')}
        </label>
        <select
          id="apply-region"
          value={regionId}
          onChange={(e) => setRegionId(e.target.value)}
          className={FIELD_CLASS}
        >
          {regions.map((r) => (
            <option key={r.id} value={r.id}>
              {localizedRegionName(r, locale)}
            </option>
          ))}
        </select>
      </div>

      {input('department', L10n.text(locale, 'department'), department, setDepartment, {
        required: true,
      })}
      {input('reference', L10n.text(locale, 'reference'), reference, setReference)}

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
          data-testid="apply_submit_button"
          className="flex-1 h-12 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          <span>{L10n.text(locale, 'submitApplication')}</span>
        </button>
      </div>
    </form>
  );
};
