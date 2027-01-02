import { AuthSession, toAccount } from '../core/authSession';
import { UserAccountEntity, isAccountEmployee } from '../types/gis';

interface ServerAssignment {
  region_id: string | null;
  district_id: string | null;
  organization_id: string | null;
  max_sensitivity: string;
  categories: string[];
  assigned_object_ids: string[];
}

type ServerListedUser = Parameters<typeof toAccount>[0] & {
  is_active: boolean;
  assignments: ServerAssignment[];
  assignments_complete: boolean;
};

interface ServerApplication {
  id: string;
  user_id: string;
  department: string;
  organization_name: string;
  verification_reference: string | null;
}

export interface AdminUserEntry {
  account: UserAccountEntity;
  application: { id: string; organizationName: string; reference: string } | null;
  /** The scope to keep when changing the role; null when the role cannot be changed safely here. */
  scope: Omit<ServerAssignment, 'assigned_object_ids'> | null;
}

/**
 * The server replaces every assignment when a role changes, and an omitted limit means "no limit".
 * Offer the change only when the single existing scope can be sent back in full.
 */
function editableScope(user: ServerListedUser): AdminUserEntry['scope'] {
  if (!user.assignments_complete || user.assignments.length !== 1) return null;
  const { region_id, district_id, organization_id, max_sensitivity, categories, assigned_object_ids } =
    user.assignments[0];
  if (assigned_object_ids?.length) return null;
  return { region_id, district_id, organization_id, max_sensitivity, categories };
}

export async function loadAdminUsers(session: AuthSession): Promise<AdminUserEntry[]> {
  const [users, applications] = await Promise.all([
    session.request<{ items: ServerListedUser[] }>('/admin/users'),
    session.request<{ items: ServerApplication[] }>('/admin/employee-verifications'),
  ]);
  const byUserId = new Map(applications.items.map((item) => [item.user_id, item]));
  const entries = users.items
    .filter((user) => user.is_active)
    .map((user): AdminUserEntry => {
      const application = byUserId.get(user.id);
      const account = { ...toAccount(user), department: application?.department ?? null };
      return {
        account,
        application: application
          ? {
              id: application.id,
              organizationName: application.organization_name,
              reference: application.verification_reference ?? '',
            }
          : null,
        scope: isAccountEmployee(account) ? editableScope(user) : null,
      };
    });
  return entries.sort((a, b) => Number(Boolean(b.application)) - Number(Boolean(a.application)));
}

export function approveEmployee(
  session: AuthSession,
  applicationId: string,
  role: string,
  reference: string
): Promise<unknown> {
  return session.request(`/admin/employee-verifications/${applicationId}/approve`, {
    method: 'POST',
    body: { role, reference: reference || null },
  });
}

export function rejectEmployee(
  session: AuthSession,
  applicationId: string,
  reason: string
): Promise<unknown> {
  return session.request(`/admin/employee-verifications/${applicationId}/reject`, {
    method: 'POST',
    body: { reason: reason || null },
  });
}

export function changeEmployeeRole(
  session: AuthSession,
  userId: string,
  role: string,
  scope: NonNullable<AdminUserEntry['scope']>
): Promise<unknown> {
  return session.request(`/admin/users/${userId}/roles`, {
    method: 'POST',
    body: { role, ...scope },
  });
}

/** The server makes up a temporary password and returns it only this once. */
export async function resetEmployeePassword(
  session: AuthSession,
  userId: string
): Promise<{ login: string; password: string }> {
  const { login, temporary_password } = await session.request<{
    login: string;
    temporary_password: string;
  }>(`/admin/users/${userId}/password`, { method: 'POST' });
  return { login, password: temporary_password };
}

export interface AdminOrganization {
  id: string;
  name: string;
  region_id: string | null;
}

export async function loadAdminOrganizations(session: AuthSession): Promise<AdminOrganization[]> {
  try {
    const { items } = await session.request<{ items: AdminOrganization[] }>('/organizations');
    return items;
  } catch {
    return [];
  }
}

export interface CreateEmployeeParams {
  login: string;
  password?: string;
  email?: string;
  fullName: string;
  phone?: string;
  department?: string;
  role: string;
  regionId: string | null;
  organizationId: string | null;
  reference?: string;
}

export interface CreatedEmployeeResult {
  id: string;
  login: string;
  temporaryPassword: string | null;
}

/** Creates a verified employee account with an admin-assigned login and password. */
export async function createEmployee(
  session: AuthSession,
  params: CreateEmployeeParams
): Promise<CreatedEmployeeResult> {
  const res = await session.request<{
    id: string;
    login: string;
    temporary_password: string | null;
  }>('/admin/users', {
    method: 'POST',
    body: {
      login: params.login.trim(),
      password: params.password ? params.password : null,
      email: params.email?.trim() ? params.email.trim().toLowerCase() : null,
      full_name: params.fullName.trim(),
      phone: params.phone?.trim() || null,
      department: params.department?.trim() || '',
      role: params.role,
      region_id: params.regionId,
      organization_id: params.organizationId,
      reference: params.reference?.trim() || null,
    },
  });
  return {
    id: res.id,
    login: res.login,
    temporaryPassword: res.temporary_password ?? null,
  };
}
