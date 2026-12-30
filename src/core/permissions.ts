import { AppLocale, AppRoute, UserAccountEntity } from '../types/gis';

export type Permission =
  | 'view_public_map'
  | 'view_operational_map'
  | 'submit_report'
  | 'view_own_reports'
  | 'view_all_reports'
  | 'assign_reports'
  | 'update_report_status'
  | 'view_registry'
  | 'create_object'
  | 'edit_object'
  | 'publish_object'
  | 'create_inspection'
  | 'view_inspections'
  | 'create_route'
  | 'approve_route'
  | 'view_sync_queue'
  | 'access_admin_panel'
  | 'manage_users'
  | 'view_audit_log'
  | 'export_demo_data';

export type CanonicalRole =
  | 'guest'
  | 'citizen'
  | 'pending_employee'
  | 'verified_employee'
  | 'infrastructure_inspector'
  | 'data_reviewer'
  | 'regional_supervisor'
  | 'system_administrator'
  | 'super_administrator';

const ROLE_PERMISSIONS: Record<CanonicalRole, readonly Permission[]> = {
  guest: ['view_public_map'],
  citizen: ['view_public_map', 'submit_report', 'view_own_reports'],
  pending_employee: ['view_public_map', 'submit_report', 'view_own_reports'],
  verified_employee: [
    'view_public_map',
    'view_operational_map',
    'submit_report',
    'view_own_reports',
    'view_all_reports',
    'update_report_status',
    'view_registry',
    'create_object',
    'edit_object',
    'view_inspections',
    'create_inspection',
    'create_route',
    'view_sync_queue',
  ],
  infrastructure_inspector: [
    'view_public_map',
    'view_operational_map',
    'submit_report',
    'view_own_reports',
    'view_all_reports',
    'update_report_status',
    'view_registry',
    'create_object',
    'edit_object',
    'view_inspections',
    'create_inspection',
    'create_route',
    'view_sync_queue',
  ],
  data_reviewer: [
    'view_public_map',
    'view_operational_map',
    'submit_report',
    'view_own_reports',
    'view_all_reports',
    'update_report_status',
    'view_registry',
    'create_object',
    'edit_object',
    'publish_object',
    'view_inspections',
    'create_inspection',
    'create_route',
    'view_sync_queue',
    'view_audit_log',
  ],
  regional_supervisor: [
    'view_public_map',
    'view_operational_map',
    'submit_report',
    'view_own_reports',
    'view_all_reports',
    'assign_reports',
    'update_report_status',
    'view_registry',
    'create_object',
    'edit_object',
    'publish_object',
    'view_inspections',
    'create_inspection',
    'create_route',
    'approve_route',
    'view_sync_queue',
    'view_audit_log',
    'export_demo_data',
  ],
  system_administrator: [
    'view_public_map',
    'view_operational_map',
    'submit_report',
    'view_own_reports',
    'view_all_reports',
    'assign_reports',
    'update_report_status',
    'view_registry',
    'create_object',
    'edit_object',
    'publish_object',
    'view_inspections',
    'create_inspection',
    'create_route',
    'approve_route',
    'view_sync_queue',
    'access_admin_panel',
    'manage_users',
    'view_audit_log',
    'export_demo_data',
  ],
  super_administrator: [
    'view_public_map',
    'view_operational_map',
    'submit_report',
    'view_own_reports',
    'view_all_reports',
    'assign_reports',
    'update_report_status',
    'view_registry',
    'create_object',
    'edit_object',
    'publish_object',
    'view_inspections',
    'create_inspection',
    'create_route',
    'approve_route',
    'view_sync_queue',
    'access_admin_panel',
    'manage_users',
    'view_audit_log',
    'export_demo_data',
  ],
};

export function resolveAccountRole(account: UserAccountEntity | null | undefined): CanonicalRole {
  if (!account) return 'guest';
  if (account.accountStatus === 'blocked') return 'guest';
  const role = account.role as CanonicalRole;
  if (!(role in ROLE_PERMISSIONS)) return 'citizen';
  // Employees require verified status to receive operational permissions
  if (
    role !== 'citizen' &&
    role !== 'pending_employee' &&
    account.employeeStatus !== 'verified'
  ) {
    return 'pending_employee';
  }
  return role;
}

export function hasPermission(
  account: UserAccountEntity | null | undefined,
  permission: Permission
): boolean {
  const role = resolveAccountRole(account);
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function canAccessRoute(
  account: UserAccountEntity | null | undefined,
  routeName: AppRoute['name'],
  adminUnlocked: boolean
): boolean {
  if (account?.accountStatus === 'blocked') {
    return routeName === 'home' || routeName === 'map' || routeName === 'auth' || routeName === 'dashboard';
  }
  switch (routeName) {
    case 'home':
    case 'dashboard':
    case 'map':
    case 'auth':
    case 'profile':
    case 'sync':
      return true;
    case 'report':
    case 'myReports':
    case 'notifications':
      return Boolean(account);
    case 'registry':
    case 'passport':
      return hasPermission(account, 'view_registry');
    case 'objectForm':
      return hasPermission(account, 'create_object');
    case 'inspections':
      return hasPermission(account, 'view_inspections');
    case 'routes':
      return hasPermission(account, 'create_route');
    case 'admin':
      return adminUnlocked && hasPermission(account, 'access_admin_panel');
    default:
      return false;
  }
}

export function getRoleDisplayName(role: string | null | undefined, locale: AppLocale): string {
  switch (role) {
    case 'citizen':
      return locale === 'ru' ? 'Гражданин' : locale === 'en' ? 'Citizen' : 'Fuqaro';
    case 'pending_employee':
      return locale === 'ru'
        ? 'Сотрудник (ожидает)'
        : locale === 'en'
        ? 'Employee (pending)'
        : 'Xodim (tasdiq kutilmoqda)';
    case 'verified_employee':
      return locale === 'ru'
        ? 'Сотрудник МЧС (Демо)'
        : locale === 'en'
        ? 'Employee (Demo)'
        : 'Xodim';
    case 'infrastructure_inspector':
      return locale === 'ru' ? 'Инспектор' : locale === 'en' ? 'Inspector' : 'Inspektor';
    case 'data_reviewer':
      return locale === 'ru'
        ? 'Проверяющий данных'
        : locale === 'en'
        ? 'Data reviewer'
        : 'Ma’lumot tekshiruvchi';
    case 'regional_supervisor':
      return locale === 'ru'
        ? 'Руководитель региона'
        : locale === 'en'
        ? 'Regional supervisor'
        : 'Hudud rahbari';
    case 'system_administrator':
    case 'super_administrator':
      return locale === 'ru'
        ? 'Администратор'
        : locale === 'en'
        ? 'Administrator'
        : 'Administrator';
    default:
      return locale === 'ru' ? 'Гость' : locale === 'en' ? 'Guest' : 'Mehmon';
  }
}
