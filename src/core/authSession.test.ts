import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from './apiClient';
import { AuthSession } from './authSession';

const KEY = 'session';
const user = { id: 'u1', login: 'xodim-a', full_name: 'A', role: 'verified_employee', employee_status: 'verified' };

let stored: Map<string, string>;
let requests: { path: string; body: Record<string, string>; token: string | null }[];
let respond: (path: string, body: Record<string, string>, token: string | null) => [number, unknown] | null;

const tokens = (n: number, role = user.role) => ({
  access_token: `access-${n}`,
  refresh_token: `refresh-${n}`,
  user: { ...user, role },
});

beforeEach(() => {
  stored = new Map();
  requests = [];
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k),
    },
    fetch: async (url: string, init: RequestInit) => {
      const path = url.replace('/api/v1', '');
      const body = JSON.parse((init.body as string) ?? '{}');
      const token = (init.headers as Record<string, string>).Authorization?.slice(7) ?? null;
      requests.push({ path, body, token });
      const result = respond(path, body, token);
      if (!result) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(result[1]), { status: result[0] });
    },
  });
});

async function signedIn(key: string | null = KEY): Promise<AuthSession> {
  respond = () => [200, tokens(1)];
  const session = new AuthSession(key);
  assert.equal((await session.signInWithPassword('xodim-a', 'p')).kind, 'signedIn');
  return session;
}

test('a remembered session is restored without its access token', async () => {
  await signedIn();
  assert.ok(!stored.get(KEY)?.includes('access-1'));
  assert.equal(new AuthSession(KEY).getAccount()?.id, 'u1');
});

test('the admin session is never written to storage', async () => {
  const session = await signedIn(null);
  assert.equal(session.getAccount()?.id, 'u1');
  assert.equal(stored.size, 0);
});

test('an administrator who signs in on the ordinary page gets the panel session only', async () => {
  const panel = new AuthSession(null);
  const session = new AuthSession(KEY, panel);
  respond = () => [200, tokens(1, 'super_administrator')];
  await session.verifyMfa('challenge', '123456');
  assert.equal(session.getAccount(), null);
  assert.equal(stored.size, 0);
  assert.equal(panel.getAccount()?.id, 'u1');
  respond = () => [200, tokens(2)];
  await session.verifyMfa('challenge', '123456');
  assert.equal(session.getAccount()?.id, 'u1');
});

test('a non-MFA administrator password sign-in gets the panel session only', async () => {
  const panel = new AuthSession(null);
  const session = new AuthSession(KEY, panel);
  respond = () => [200, tokens(1, 'super_administrator')];
  const result = await session.signInWithPassword('admin', 'secret123');
  assert.equal(result.kind, 'signedIn');
  assert.equal(requests.at(-1)?.body.audience, 'employee');
  assert.equal(session.getAccount(), null);
  assert.equal(stored.size, 0);
  assert.equal(panel.getAccount()?.id, 'u1');

  await panel.signInWithPassword('admin', 'secret123');
  assert.equal(requests.at(-1)?.body.audience, 'admin');
});

test('a password that still needs MFA does not sign the user in', async () => {
  respond = () => [200, { mfa_required: true, mfa_setup_required: true, mfa_challenge_token: 't' }];
  const session = new AuthSession(KEY);
  assert.deepEqual(await session.signInWithPassword('a', 'p'), { kind: 'mfa', token: 't', setupRequired: true });
  assert.equal(session.getAccount(), null);
});

test('a Google credential signs the citizen in', async () => {
  respond = (path, body) =>
    path === '/auth/google' && body.credential === 'id-token' ? [200, tokens(1, 'citizen')] : [401, {}];
  const session = new AuthSession(KEY);
  assert.equal((await session.signInWithGoogle('id-token')).role, 'citizen');
  assert.equal(new AuthSession(KEY).getAccount()?.id, 'u1');
});

test('a Google credential for the primary super-admin opens the panel session only', async () => {
  respond = (path, body) =>
    path === '/auth/google' && body.credential === 'admin-id-token'
      ? [200, tokens(1, 'super_administrator')]
      : [401, {}];
  const panel = new AuthSession(null);
  const session = new AuthSession(KEY, panel);
  const account = await session.signInWithGoogle('admin-id-token');
  assert.equal(account.role, 'super_administrator');
  assert.equal(session.getAccount(), null);
  assert.equal(stored.size, 0);
  assert.equal(panel.getAccount()?.role, 'super_administrator');
});

test('a role edited in storage is replaced by the server role', async () => {
  await signedIn();
  stored.set(KEY, stored.get(KEY)!.replace('verified_employee', 'super_administrator'));
  const session = new AuthSession(KEY);
  respond = () => [200, tokens(2, 'citizen')];
  await session.refresh();
  assert.equal(session.getAccount()?.role, 'citizen');
});

test('parallel requests share one refresh, because a refresh token works once', async () => {
  await signedIn();
  const session = new AuthSession(KEY);
  respond = (path) => (path === '/auth/refresh' ? [200, tokens(2)] : [200, {}]);
  await Promise.all([session.request('/a'), session.request('/b'), session.refresh()]);
  assert.equal(requests.filter((r) => r.path === '/auth/refresh').length, 1);
});

test('a refresh uses the token another tab has rotated in the meantime', async () => {
  const session = await signedIn();
  stored.set(KEY, stored.get(KEY)!.replace('refresh-1', 'refresh-other-tab'));
  respond = () => [200, tokens(3)];
  await session.refresh();
  assert.equal(requests.at(-1)?.body.refresh_token, 'refresh-other-tab');
});

test('an expired access token is renewed and the request repeated', async () => {
  const session = await signedIn();
  respond = (path, _body, token) => {
    if (path === '/auth/refresh') return [200, tokens(2)];
    return token === 'access-2' ? [200, { ok: true }] : [401, { detail: { code: 'invalid_token' } }];
  };
  assert.deepEqual(await session.request('/a'), { ok: true });
});

test('a rejected refresh ends the session, an unreachable server does not', async () => {
  const session = await signedIn();
  let expired = 0;
  session.onExpired = () => expired++;

  respond = () => null;
  await assert.rejects(session.refresh(), (err: ApiError) => err.isUnreachable);
  assert.equal(session.getAccount()?.id, 'u1');

  respond = () => [401, { detail: { code: 'session_revoked', message: 'x' } }];
  await assert.rejects(session.refresh());
  assert.equal(session.getAccount(), null);
  assert.equal(stored.has(KEY), false);
  assert.equal(expired, 1);
});

test('signing out clears this device at once and revokes the server session', async () => {
  const session = await signedIn();
  respond = () => [200, {}];
  const done = session.signOut();
  assert.equal(session.getAccount(), null);
  assert.equal(stored.has(KEY), false);
  await done;
  assert.deepEqual(requests.at(-1), { path: '/auth/logout', body: {}, token: 'access-1' });
});

test('signing out during a refresh does not bring the session back', async () => {
  const session = await signedIn();
  respond = () => [200, tokens(2)];
  const refreshing = session.refresh();
  void session.signOut();
  await assert.rejects(refreshing);
  assert.equal(session.getAccount(), null);
});
