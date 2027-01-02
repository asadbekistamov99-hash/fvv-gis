import React, { useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { adminSession } from '../core/authSession';
import { localizedRegionName } from '../core/geoUtils';
import { L10n, apiErrorText } from '../core/localization';
import { isStrongPassword } from '../core/password';
import {
  AdminOrganization,
  CreatedEmployeeResult,
  createEmployee,
  loadAdminOrganizations,
} from '../data/adminUsersApi';
import { AppLocale, RegionEntity } from '../types/gis';
import { ModalSheet } from './CommonComponents';

const FIELD_CLASS =
  'w-full h-11 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3.5 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--primary)]';

const BASE_ROLE_OPTIONS = [
  'verified_employee',
  'infrastructure_inspector',
  'data_reviewer',
  'regional_supervisor',
];

const ROLE_LABELS: Record<string, Record<AppLocale, string>> = {
  verified_employee: {
    uz: 'Tasdiqlangan xodim',
    ru: 'Подтверждённый сотрудник',
    en: 'Verified employee',
  },
  infrastructure_inspector: {
    uz: 'Infratuzilma inspektori',
    ru: 'Инспектор инфраструктуры',
    en: 'Infrastructure inspector',
  },
  data_reviewer: {
    uz: 'Ma’lumot tekshiruvchisi',
    ru: 'Проверяющий данных',
    en: 'Data reviewer',
  },
  regional_supervisor: {
    uz: 'Hudud rahbari',
    ru: 'Руководитель региона',
    en: 'Regional supervisor',
  },
  system_administrator: {
    uz: 'Tizim administratori',
    ru: 'Системный администратор',
    en: 'System administrator',
  },
};

const LOGIN_PRESETS = [
  { login: 'inspektor', fullName: 'Inspektor', role: 'infrastructure_inspector', label: 'inspektor' },
  { login: 'xodim-a', fullName: 'Xodim A', role: 'verified_employee', label: 'xodim-a' },
  { login: 'xodim-b', fullName: 'Xodim B', role: 'verified_employee', label: 'xodim-b' },
  { login: 'xodim-c', fullName: 'Xodim C', role: 'infrastructure_inspector', label: 'xodim-c' },
  { login: 'tekshiruvchi', fullName: 'Ma’lumot tekshiruvchisi', role: 'data_reviewer', label: 'tekshiruvchi' },
  { login: 'rahbar', fullName: 'Hudud rahbari', role: 'regional_supervisor', label: 'rahbar' },
];

export const CreateEmployeeModal: React.FC<{
  open: boolean;
  locale: AppLocale;
  regions: RegionEntity[];
  canAssignAdminRole: boolean;
  onClose: () => void;
  onCreated: (result: CreatedEmployeeResult) => void | Promise<void>;
}> = ({ open, locale, regions, canAssignAdminRole, onClose, onCreated }) => {
  const [fullName, setFullName] = useState('');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [department, setDepartment] = useState('');
  const [reference, setReference] = useState('');
  const [role, setRole] = useState('verified_employee');
  const [regionId, setRegionId] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [organizations, setOrganizations] = useState<AdminOrganization[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roleOptions = canAssignAdminRole
    ? [...BASE_ROLE_OPTIONS, 'system_administrator']
    : BASE_ROLE_OPTIONS;

  useEffect(() => {
    if (!open) return;
    setError(null);
    let active = true;
    void loadAdminOrganizations(adminSession).then((items) => {
      if (active) setOrganizations(items);
    });
    return () => {
      active = false;
    };
  }, [open]);

  const resetForm = () => {
    setFullName('');
    setLogin('');
    setPassword('');
    setEmail('');
    setPhone('');
    setDepartment('');
    setReference('');
    setRole('verified_employee');
    setRegionId('');
    setOrganizationId('');
    setError(null);
  };

  const handleClose = () => {
    if (busy) return;
    resetForm();
    onClose();
  };

  const validate = (): string | null => {
    if (fullName.trim().length < 2) {
      return L10n.pick(
        locale,
        'To‘liq ism kamida 2 ta belgidan iborat bo‘lsin.',
        'Полное имя должно содержать минимум 2 символа.',
        'Full name must be at least 2 characters.'
      );
    }
    if (!/^[a-z0-9][a-z0-9._-]{2,39}$/i.test(login.trim())) {
      return L10n.text(locale, 'loginRules');
    }
    if (password && !isStrongPassword(password)) {
      return L10n.text(locale, 'password_rules');
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await createEmployee(adminSession, {
        fullName,
        login,
        password: password || undefined,
        email: email || undefined,
        phone,
        department,
        reference,
        role,
        regionId: regionId || null,
        organizationId: organizationId || null,
      });
      resetForm();
      await onCreated(result);
    } catch (err) {
      setError(apiErrorText(locale, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalSheet
      open={open}
      onClose={handleClose}
      title={L10n.text(locale, 'adminCreateEmployee')}
      subtitle={L10n.text(locale, 'adminCreateEmployeeSubtitle')}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" data-testid="admin_create_employee_form">
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
            {L10n.pick(
              locale,
              'Tezkor shablon (avvalgi nomlar)',
              'Быстрый шаблон (прежние логины)',
              'Quick template (previous logins)'
            )}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {LOGIN_PRESETS.map((preset) => (
              <button
                key={preset.login}
                type="button"
                onClick={() => {
                  setLogin(preset.login);
                  setFullName(preset.fullName);
                  setRole(preset.role);
                  setError(null);
                }}
                data-testid={`preset_${preset.login}`}
                className="min-h-[44px] px-3 rounded-xl border border-[var(--outline)]/50 bg-[var(--surface-elevated)]/60 text-xs font-mono font-bold text-[var(--ink)] hover:border-[var(--primary)] cursor-pointer whitespace-nowrap"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="create-emp-fullname" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
            {L10n.text(locale, 'name')}
          </label>
          <input
            id="create-emp-fullname"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            data-testid="create_employee_fullname"
            className={FIELD_CLASS}
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="create-emp-login" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'loginName')}
            </label>
            <input
              id="create-emp-login"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="a.karimov"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              data-testid="create_employee_login"
              className={FIELD_CLASS}
              required
            />
          </div>

          <div>
            <label htmlFor="create-emp-role" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'adminRoleLabel')}
            </label>
            <select
              id="create-emp-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              data-testid="create_employee_role"
              className={FIELD_CLASS}
            >
              {roleOptions.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]?.[locale] ?? r}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="create-emp-password" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
            {L10n.text(locale, 'adminOptionalPassword')}
          </label>
          <input
            id="create-emp-password"
            type="password"
            autoComplete="new-password"
            placeholder={L10n.text(locale, 'password_rules')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            data-testid="create_employee_password"
            className={FIELD_CLASS}
          />
        </div>

        <div>
          <label htmlFor="create-emp-email" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
            {L10n.text(locale, 'googleEmailOptional')}
          </label>
          <input
            id="create-emp-email"
            type="email"
            autoComplete="off"
            placeholder="name@gmail.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            data-testid="create_employee_email"
            className={FIELD_CLASS}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="create-emp-region" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'region')}
            </label>
            <select
              id="create-emp-region"
              value={regionId}
              onChange={(e) => setRegionId(e.target.value)}
              data-testid="create_employee_region"
              className={FIELD_CLASS}
            >
              <option value="">{L10n.text(locale, 'adminAnyRegion')}</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {localizedRegionName(r, locale)}
                </option>
              ))}
            </select>
          </div>

          {organizations.length > 0 && (
            <div>
              <label htmlFor="create-emp-org" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
                {L10n.text(locale, 'organization')}
              </label>
              <select
                id="create-emp-org"
                value={organizationId}
                onChange={(e) => setOrganizationId(e.target.value)}
                data-testid="create_employee_organization"
                className={FIELD_CLASS}
              >
                <option value="">{L10n.text(locale, 'adminNoOrganization')}</option>
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="create-emp-phone" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'contactPhoneOptional')}
            </label>
            <input
              id="create-emp-phone"
              type="tel"
              placeholder="+998901234567"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={FIELD_CLASS}
            />
          </div>

          <div>
            <label htmlFor="create-emp-dept" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
              {L10n.text(locale, 'department')}
            </label>
            <input
              id="create-emp-dept"
              type="text"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className={FIELD_CLASS}
            />
          </div>
        </div>

        <div>
          <label htmlFor="create-emp-ref" className="block text-xs font-semibold text-[var(--ink-muted)] mb-1">
            {L10n.text(locale, 'reference')}
          </label>
          <input
            id="create-emp-ref"
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            className={FIELD_CLASS}
          />
        </div>

        {error && (
          <p data-testid="create_employee_error" className="text-xs font-semibold text-[var(--error)]">
            {error}
          </p>
        )}

        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={handleClose}
            className="h-11 px-4 rounded-xl border border-[var(--outline)] text-sm font-semibold text-[var(--ink)] cursor-pointer disabled:opacity-50"
          >
            {L10n.text(locale, 'cancel')}
          </button>
          <button
            type="submit"
            disabled={busy}
            data-testid="create_employee_submit"
            className="flex-1 h-11 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-95 cursor-pointer disabled:opacity-50"
          >
            <UserPlus className="w-4 h-4" />
            <span>{L10n.text(locale, 'adminCreateEmployee')}</span>
          </button>
        </div>
      </form>
    </ModalSheet>
  );
};
