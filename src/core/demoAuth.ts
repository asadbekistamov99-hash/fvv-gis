import { UserAccountEntity } from '../types/gis';

/**
 * DEMO-ONLY authentication helper.
 *
 * IMPORTANT:
 * - No real Google OAuth tokens, client secrets, or backend credentials live here.
 * - Production builds MUST authenticate users via a secure backend (Argon2/bcrypt + HttpOnly sessions)
 *   and real Google OAuth 2.0 / OIDC authorization flows.
 * - The lightweight digest below is strictly for offline demo presentation flow testing.
 */
export function demoDigest(input: string): string {
  const s = `fvv-demo-v1:${input}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
  }
  return `demo_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

export interface DemoGoogleProfile {
  accountId: string;
  fullName: string;
  email: string;
  phone?: string;
  avatarInitials: string;
  avatarColor: string;
  regionId: string;
}

export const DEMO_GOOGLE_PROFILES: readonly DemoGoogleProfile[] = [
  {
    accountId: 'acc-citizen-1',
    fullName: 'Azizbek Karimov (DEMO)',
    email: 'azizbek.karimov@demo.example',
    phone: '+998900000001',
    avatarInitials: 'AK',
    avatarColor: '#0EA5E9',
    regionId: 'UZ-TK',
  },
  {
    accountId: 'acc-citizen-2',
    fullName: 'Madina Toshmatova (DEMO)',
    email: 'madina.t@demo.example',
    phone: '+998900000003',
    avatarInitials: 'MT',
    avatarColor: '#10B981',
    regionId: 'UZ-SA',
  },
  {
    accountId: 'acc-citizen-3',
    fullName: 'Javohir Rakhimov (DEMO)',
    email: 'javohir.r@demo.example',
    avatarInitials: 'JR',
    avatarColor: '#8B5CF6',
    regionId: 'UZ-BU',
  },
];

export interface DemoEmployeeCredentialSpec {
  accountId: string;
  username: string;
  labelUz: string;
  labelRu: string;
  labelEn: string;
  role: string;
  defaultDigest: string;
  demoHint: string;
}

/**
 * Demo employee directory digests (NO real passwords or secrets).
 * Production MUST replace this with server-side auth API calls.
 */
export const DEMO_EMPLOYEE_LOGIN_SPECS: readonly DemoEmployeeCredentialSpec[] = [
  {
    accountId: 'acc-emp-1',
    username: 'xodim',
    labelUz: 'Xodim',
    labelRu: 'Сотрудник',
    labelEn: 'Employee',
    role: 'verified_employee',
    defaultDigest: demoDigest('demo-xodim'),
    demoHint: 'xodim / demo-xodim',
  },
  {
    accountId: 'acc-emp-3',
    username: 'inspektor',
    labelUz: 'Inspektor',
    labelRu: 'Инспектор',
    labelEn: 'Inspector',
    role: 'infrastructure_inspector',
    defaultDigest: demoDigest('demo-inspektor'),
    demoHint: 'inspektor / demo-inspektor',
  },
  {
    accountId: 'acc-supervisor',
    username: 'rahbar',
    labelUz: 'Hudud rahbari',
    labelRu: 'Руководитель региона',
    labelEn: 'Regional supervisor',
    role: 'regional_supervisor',
    defaultDigest: demoDigest('demo-rahbar'),
    demoHint: 'rahbar / demo-rahbar',
  },
  {
    accountId: 'acc-admin',
    username: 'admin',
    labelUz: 'Administrator',
    labelRu: 'Администратор',
    labelEn: 'Administrator',
    role: 'system_administrator',
    defaultDigest: demoDigest('demo-admin'),
    demoHint: 'admin / demo-admin',
  },
];

export type EmployeeLoginResult =
  | { ok: true; account: UserAccountEntity; mustChangePassword: boolean }
  | { ok: false; code: 'INVALID_CREDENTIALS' | 'ACCOUNT_BLOCKED' | 'NOT_VERIFIED'; error: string };

export function authenticateDemoEmployee(params: {
  accounts: UserAccountEntity[];
  username: string;
  password: string;
  customDigests: Record<string, string>;
}): EmployeeLoginResult {
  const cleanUser = params.username.trim().toLowerCase();
  const cleanPass = params.password.trim();
  if (!cleanUser || !cleanPass) {
    return {
      ok: false,
      code: 'INVALID_CREDENTIALS',
      error: 'Login va parol kiritilishi shart.',
    };
  }

  const spec = DEMO_EMPLOYEE_LOGIN_SPECS.find((s) => s.username === cleanUser);
  const account = params.accounts.find(
    (a) =>
      (a.username && a.username.toLowerCase() === cleanUser) ||
      (spec && a.id === spec.accountId)
  );

  if (!account) {
    return {
      ok: false,
      code: 'INVALID_CREDENTIALS',
      error: 'Login yoki parol noto‘g‘ri.',
    };
  }

  if (account.accountStatus === 'blocked') {
    return {
      ok: false,
      code: 'ACCOUNT_BLOCKED',
      error: 'Bu hisob administrator tomonidan bloklangan.',
    };
  }

  const expectedDigest =
    params.customDigests[account.id] ?? spec?.defaultDigest ?? demoDigest('demo-xodim');
  if (demoDigest(cleanPass) !== expectedDigest) {
    return {
      ok: false,
      code: 'INVALID_CREDENTIALS',
      error: 'Login yoki parol noto‘g‘ri.',
    };
  }

  if (account.employeeStatus !== 'verified') {
    return {
      ok: false,
      code: 'NOT_VERIFIED',
      error: 'Xodim hisobi hali tasdiqlanmagan.',
    };
  }

  return {
    ok: true,
    account,
    mustChangePassword: Boolean(account.mustChangePassword),
  };
}

export function validateNewPassword(newPassword: string): { ok: true } | { ok: false; error: string } {
  const trimmed = newPassword.trim();
  if (trimmed.length < 8) {
    return { ok: false, error: 'Parol kamida 8 ta belgidan iborat bo‘lishi kerak.' };
  }
  if (!/[A-Za-z]/.test(trimmed) || !/\d/.test(trimmed)) {
    return { ok: false, error: 'Parolda kamida 1 ta harf va 1 ta raqam bo‘lishi kerak.' };
  }
  return { ok: true };
}
