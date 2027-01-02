import { UserAccountEntity, isAccountAdmin } from '../types/gis';
import { ApiError, ApiRequest, callApi } from './apiClient';

const USER_SESSION_KEY = 'fvv_gis_session_v1';
const ADMIN_SESSION_KEY = 'fvv_gis_admin_session_v1';
const DEVICE_ID = 'web';

interface ServerUser {
  id: string;
  login: string | null;
  email: string | null;
  phone: string | null;
  full_name: string;
  role: string;
  employee_status: string | null;
  organization_id: string | null;
  region_id: string | null;
  district_id: string | null;
  policy_epoch: number;
  is_synthetic: boolean;
}

interface SessionResponse {
  access_token: string;
  refresh_token: string;
  user: ServerUser;
}

interface MfaRequiredResponse {
  mfa_required: true;
  mfa_setup_required: boolean;
  mfa_challenge_token: string;
}

interface SessionRecord {
  refreshToken: string;
  account: UserAccountEntity;
}

export interface EmployeeApplicationParams {
  login: string;
  password: string;
  fullName: string;
  phone: string;
  organizationId: string | null;
  organizationName: string;
  regionId: string;
  department: string;
  verificationReference: string;
  isSynthetic: boolean;
}

export type PasswordResult =
  | { kind: 'signedIn'; account: UserAccountEntity }
  | { kind: 'mfa'; token: string; setupRequired: boolean };

export function toAccount(user: ServerUser): UserAccountEntity {
  return {
    id: user.id,
    login: user.login,
    email: user.email,
    phone: user.phone,
    fullName: user.full_name,
    role: user.role,
    employeeStatus: user.employee_status,
    organizationId: user.organization_id,
    regionId: user.region_id,
    districtId: user.district_id,
    policyEpoch: user.policy_epoch,
    isSynthetic: user.is_synthetic,
  };
}

/**
 * One signed-in server session. The refresh token is single-use: presenting an old one makes
 * the server revoke the session, so refreshes are serialized within and across tabs.
 */
export class AuthSession {
  /** Called when the server ends the session, as opposed to the user signing out. */
  onExpired: (() => void) | null = null;

  private record: SessionRecord | null;
  private accessToken: string | null = null;
  /** False while storage refuses writes, when the copy there is outdated. */
  private persisted = true;
  private refreshing: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();

  /** Without a storage key the session lives in memory and ends when the page is closed. */
  constructor(
    private readonly storageKey: string | null,
    /** Holds the session instead when an administrator signs in here. */
    private readonly administrators: AuthSession | null = null,
    /** "tab" keeps the session through a page reload, until the tab is closed. */
    private readonly lifetime: 'device' | 'tab' = 'device'
  ) {
    this.record = this.readStored();
  }

  getAccount = (): UserAccountEntity | null => this.record?.account ?? null;

  subscribe = (listener: () => void): (() => void) => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== this.storageKey && event.key !== null) return;
      this.record = this.readStored();
      this.accessToken = null;
      listener();
    };
    this.listeners.add(listener);
    if (this.storageKey) window.addEventListener('storage', onStorage);
    return () => {
      this.listeners.delete(listener);
      if (this.storageKey) window.removeEventListener('storage', onStorage);
    };
  };

  /** Employees and primary super-administrator Google sign-in. */
  async signInWithGoogle(credential: string): Promise<UserAccountEntity> {
    const response = await callApi<SessionResponse>('/auth/google', {
      method: 'POST',
      body: { credential, device_id: DEVICE_ID },
    });
    const holder = isAccountAdmin(toAccount(response.user)) ? this.administrators : null;
    return (holder ?? this).accept(response);
  }

  /** Employees and administrators. */
  async signInWithPassword(
    login: string,
    password: string,
    audience?: 'employee' | 'admin'
  ): Promise<PasswordResult> {
    const resolvedAudience = audience ?? (this.administrators ? 'employee' : 'admin');
    const response = await callApi<SessionResponse | MfaRequiredResponse>('/auth/login', {
      method: 'POST',
      body: { login, password, device_id: DEVICE_ID, audience: resolvedAudience },
    });
    if ('mfa_required' in response) {
      return {
        kind: 'mfa',
        token: response.mfa_challenge_token,
        setupRequired: response.mfa_setup_required,
      };
    }
    const holder = isAccountAdmin(toAccount(response.user)) ? this.administrators : null;
    return { kind: 'signedIn', account: (holder ?? this).accept(response) };
  }

  /** One-time first-run administrator setup when no admin exists yet on the server. */
  async bootstrapAdmin(
    login: string,
    password: string,
    fullName = 'Administrator'
  ): Promise<UserAccountEntity> {
    const response = await callApi<SessionResponse>('/auth/bootstrap-admin', {
      method: 'POST',
      body: { login: login.trim(), password, full_name: fullName.trim(), device_id: DEVICE_ID },
    });
    const holder = isAccountAdmin(toAccount(response.user)) ? this.administrators : null;
    return (holder ?? this).accept(response);
  }

  /** Creates an employee account that waits for an administrator's approval, and signs in to it. */
  async applyAsEmployee(params: EmployeeApplicationParams): Promise<UserAccountEntity> {
    return this.accept(
      await callApi<SessionResponse>('/auth/register', {
        method: 'POST',
        body: {
          login: params.login,
          password: params.password,
          device_id: DEVICE_ID,
          full_name: params.fullName,
          phone: params.phone || null,
          organization_id: params.organizationId,
          organization_name: params.organizationName,
          region_id: params.regionId,
          department: params.department,
          verification_reference: params.verificationReference || null,
          is_synthetic: params.isSynthetic,
        },
      })
    );
  }

  /** Returns the secret the user adds to an authenticator app. */
  async enrollMfa(token: string): Promise<string> {
    const { secret } = await callApi<{ secret: string }>('/auth/mfa/enroll', {
      method: 'POST',
      body: { challenge_token: token },
    });
    return secret;
  }

  async verifyMfa(token: string, code: string): Promise<UserAccountEntity> {
    const response = await callApi<SessionResponse>('/auth/mfa/verify', {
      method: 'POST',
      body: { challenge_token: token, code, device_id: DEVICE_ID },
    });
    const holder = isAccountAdmin(toAccount(response.user)) ? this.administrators : null;
    return (holder ?? this).accept(response);
  }

  /** Calls the API as the signed-in user, renewing the short-lived access token when needed. */
  async request<T>(path: string, init: ApiRequest = {}): Promise<T> {
    if (!this.accessToken) await this.refresh();
    try {
      return await callApi<T>(path, { ...init, token: this.accessToken });
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401) throw err;
      await this.refresh();
      return callApi<T>(path, { ...init, token: this.accessToken });
    }
  }

  /** Confirms the session with the server and picks up role changes. Rejects if it has ended. */
  refresh(): Promise<void> {
    this.refreshing ??= this.withCrossTabLock(() => this.rotateToken()).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async updateFullName(fullName: string): Promise<void> {
    const user = await this.request<ServerUser>('/users/me', {
      method: 'PATCH',
      body: { full_name: fullName },
    });
    if (this.record) this.setRecord({ ...this.record, account: toAccount(user) });
  }

  /** The server ends the account's other sessions. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.request('/users/me/password', {
      method: 'POST',
      body: { current_password: currentPassword, new_password: newPassword },
    });
  }

  async deleteAccount(): Promise<void> {
    await this.request('/users/me', { method: 'DELETE' });
    this.clear();
  }

  /** Signs out on this device at once, then asks the server to revoke the session if it is reachable. */
  async signOut(): Promise<void> {
    const { record, accessToken } = this;
    if (!record) return;
    this.clear();
    const revoke = (token: string) => callApi('/auth/logout', { method: 'POST', token });
    try {
      if (accessToken) {
        try {
          await revoke(accessToken);
          return;
        } catch (err) {
          if (!(err instanceof ApiError) || err.status !== 401) throw err;
        }
      }
      const renewed = await callApi<SessionResponse>('/auth/refresh', {
        method: 'POST',
        body: { refresh_token: record.refreshToken },
      });
      await revoke(renewed.access_token);
    } catch {
      // Unreachable or already ended; the server expires the session on its own.
    }
  }

  private get storage(): Storage {
    return this.lifetime === 'tab' ? sessionStorage : localStorage;
  }

  private async rotateToken(): Promise<void> {
    if (this.storageKey && this.persisted) this.record = this.readStored();
    const current = this.record;
    if (!current) throw new ApiError(401, 'signed_out', '');
    try {
      const response = await callApi<SessionResponse>('/auth/refresh', {
        method: 'POST',
        body: { refresh_token: current.refreshToken },
      });
      // Signed out while waiting: do not bring the session back.
      if (this.record !== current) throw new ApiError(401, 'signed_out', '');
      this.accept(response);
    } catch (err) {
      const rejected = err instanceof ApiError && [401, 403, 422].includes(err.status);
      if (rejected && this.record === current) {
        this.clear();
        this.onExpired?.();
      }
      throw err;
    }
  }

  private withCrossTabLock(run: () => Promise<void>): Promise<void> {
    // Web Locks exist only on secure origins.
    if (!this.storageKey || typeof navigator === 'undefined' || !navigator.locks) return run();
    return navigator.locks.request(this.storageKey, run) as Promise<void>;
  }

  private accept(response: SessionResponse): UserAccountEntity {
    const account = toAccount(response.user);
    this.accessToken = response.access_token;
    this.setRecord({ refreshToken: response.refresh_token, account });
    return account;
  }

  private clear(): void {
    this.accessToken = null;
    this.setRecord(null);
  }

  private setRecord(record: SessionRecord | null): void {
    this.record = record;
    if (this.storageKey) {
      try {
        if (record) this.storage.setItem(this.storageKey, JSON.stringify(record));
        else this.storage.removeItem(this.storageKey);
        this.persisted = true;
      } catch {
        // The session continues in memory until the page is closed.
        this.persisted = false;
      }
    }
    this.listeners.forEach((listener) => listener());
  }

  private readStored(): SessionRecord | null {
    if (!this.storageKey) return null;
    try {
      const parsed = JSON.parse(this.storage.getItem(this.storageKey) ?? 'null') as SessionRecord | null;
      return parsed?.refreshToken && parsed.account?.id ? parsed : null;
    } catch {
      return null;
    }
  }
}

/** An administrator's session ends with the browser tab. */
export const adminSession = new AuthSession(ADMIN_SESSION_KEY, null, 'tab');

export const userSession = new AuthSession(USER_SESSION_KEY, adminSession);
