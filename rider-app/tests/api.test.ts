import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

// api.ts needs React Native modules, which do not run in Node. They are replaced by small fakes before it loads, so the
// real request code (timeouts, retries, cancellation, token refresh) runs against a fake `fetch`.
type Listener = (state: { isConnected: boolean | null }) => void;
let netListener: Listener = () => {};
const secure = new Map<string, string>();
const asyncStore = new Map<string, string>();

const fakes: Record<string, unknown> = {
  '@react-native-async-storage/async-storage': {
    __esModule: true,
    default: {
      getItem: async (k: string) => asyncStore.get(k) ?? null,
      removeItem: async (k: string) => { asyncStore.delete(k); },
    },
  },
  '@react-native-community/netinfo': { __esModule: true, default: { addEventListener: (fn: Listener) => { netListener = fn; return () => {}; } } },
  './secureStorage': {
    secureGet: async (k: string) => secure.get(k) ?? null,
    secureSet: async (k: string, v: string) => { secure.set(k, v); },
    secureDelete: async (k: string) => { secure.delete(k); },
  },
  'expo-file-system/legacy': { cacheDirectory: null },
  'expo-crypto': { randomUUID: () => 'test-uuid' },
  './sentry': { recordRequest: () => {} },
};
const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
const realLoad = loader._load;
loader._load = function (request: string, ...rest: unknown[]) {
  return request in fakes ? fakes[request] : realLoad.call(this, request, ...rest);
};
(globalThis as { __DEV__?: boolean }).__DEV__ = false;
process.env.EXPO_PUBLIC_API_URL = 'https://api.test';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { api, get, post, setTokens, setAuthChangeHandler, NetworkError, ApiRequestError, RequestCancelled } = require('../src/lib/api') as typeof import('../src/lib/api');

// ---- A fake server behind fetch ----

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };
type Reply = { status: number; body?: unknown } | 'network-error' | 'hang';
let calls: Call[] = [];
let script: (call: Call, n: number) => Reply = () => ({ status: 200, body: { success: true, data: {} } });

const okBody = (data: unknown) => ({ success: true, data });

globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const call: Call = { url: String(input), method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string>) }, body: init?.body as string | undefined };
  calls.push(call);
  const reply = script(call, calls.length);
  if (reply === 'network-error') throw new TypeError('Network request failed');
  if (reply === 'hang') {
    // Never answers; ends only when the request is aborted (timeout or cancel), like a real fetch.
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
  }
  return new Response(JSON.stringify(reply.body ?? null), { status: reply.status, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

beforeEach(async () => {
  calls = [];
  script = () => ({ status: 200, body: okBody({}) });
  netListener({ isConnected: true });
  setAuthChangeHandler(null);
  await setTokens(null);
  secure.clear();
});

// ---- Tests ----

test('a read is sent to /api/v1 with the access token', async () => {
  await setTokens({ accessToken: 'access-1', refreshToken: 'refresh-1' });
  script = () => ({ status: 200, body: okBody({ hello: 'rider' }) });
  const res = await get<{ hello: string }>('/auth/me');
  assert.deepEqual(res.data, { hello: 'rider' });
  assert.equal(calls[0].url, 'https://api.test/api/v1/auth/me');
  assert.equal(calls[0].headers.Authorization, 'Bearer access-1');
});

test('a read is retried after 503 and succeeds on the third try', async () => {
  script = (_c, n) => (n < 3 ? { status: 503, body: { success: false, error: { code: 'DOWN', message: 'Down' } } } : { status: 200, body: okBody({ ok: true }) });
  const res = await get<{ ok: boolean }>('/routes');
  assert.equal(res.data.ok, true);
  assert.equal(calls.length, 3);
});

test('a write without an idempotency key is never sent twice', async () => {
  script = () => ({ status: 503, body: { success: false, error: { code: 'DOWN', message: 'Down' } } });
  await assert.rejects(post('/deliveries', { name: 'x' }), (err: unknown) => err instanceof ApiRequestError && err.status === 503);
  assert.equal(calls.length, 1);
});

test('a write with an idempotency key is retried after a network error', async () => {
  script = (_c, n) => (n === 1 ? 'network-error' : { status: 200, body: okBody({ saved: true }) });
  const res = await api<{ saved: boolean }>('/deliveries', { method: 'POST', body: { a: 1 }, headers: { 'Idempotency-Key': 'key-1' } });
  assert.equal(res.data.saved, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].headers['Idempotency-Key'], 'key-1', 'the same key on the retry');
});

test('offline: fails at once with NetworkError and sends nothing', async () => {
  netListener({ isConnected: false });
  await assert.rejects(get('/routes'), (err: unknown) => err instanceof NetworkError && err instanceof TypeError);
  assert.equal(calls.length, 0);
});

test('a request that gets no answer times out with NetworkError(timedOut)', async () => {
  script = () => 'hang';
  await assert.rejects(
    api('/deliveries', { method: 'POST', body: {}, timeoutMs: 40 }),
    (err: unknown) => err instanceof NetworkError && err.timedOut === true,
  );
  assert.equal(calls.length, 1, 'a write without a key is not repeated after a timeout');
});

test('cancelling rejects with RequestCancelled and is not retried', async () => {
  script = () => 'hang';
  const controller = new AbortController();
  const pending = api('/v2/places', { query: { q: 'x' }, signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(pending, (err: unknown) => err instanceof RequestCancelled);
  assert.equal(calls.length, 1);
});

test('two requests that get 401 at the same time renew the session once, then both succeed', async () => {
  await setTokens({ accessToken: 'old', refreshToken: 'refresh-1' });
  script = (call) => {
    if (call.url.endsWith('/auth/refresh')) return { status: 200, body: okBody({ accessToken: 'new', refreshToken: 'refresh-2' }) };
    return call.headers.Authorization === 'Bearer new'
      ? { status: 200, body: okBody({ ok: true }) }
      : { status: 401, body: { success: false, error: { code: 'TOKEN_EXPIRED', message: 'Expired' } } };
  };
  const [a, b] = await Promise.all([get('/routes'), get('/deliveries')]);
  assert.equal((a.data as { ok: boolean }).ok, true);
  assert.equal((b.data as { ok: boolean }).ok, true);
  assert.equal(calls.filter((c) => c.url.endsWith('/auth/refresh')).length, 1, 'one renewal for both');
  assert.equal(secure.get('dp_rider_tokens_v1'), JSON.stringify({ accessToken: 'new', refreshToken: 'refresh-2' }), 'new tokens saved in the secure store');
});

test('a refused renewal signs the rider out (tokens cleared, handler told)', async () => {
  await setTokens({ accessToken: 'old', refreshToken: 'bad' });
  const changes: unknown[] = [];
  setAuthChangeHandler((t) => changes.push(t));
  script = (call) => (call.url.endsWith('/auth/refresh')
    ? { status: 401, body: { success: false, error: { code: 'INVALID_TOKEN', message: 'No' } } }
    : { status: 401, body: { success: false, error: { code: 'TOKEN_EXPIRED', message: 'Expired' } } });
  await assert.rejects(get('/routes'), (err: unknown) => err instanceof ApiRequestError && err.status === 401);
  assert.deepEqual(changes, [null]);
  assert.equal(secure.has('dp_rider_tokens_v1'), false);
});

test('no connection while renewing keeps the rider signed in', async () => {
  await setTokens({ accessToken: 'old', refreshToken: 'refresh-1' });
  const changes: unknown[] = [];
  setAuthChangeHandler((t) => changes.push(t));
  script = (call) => (call.url.endsWith('/auth/refresh') ? 'network-error' : { status: 401, body: { success: false, error: { code: 'TOKEN_EXPIRED', message: 'Expired' } } });
  await assert.rejects(get('/routes'), (err: unknown) => err instanceof NetworkError);
  assert.deepEqual(changes, [], 'not signed out');
  assert.equal(secure.get('dp_rider_tokens_v1'), JSON.stringify({ accessToken: 'old', refreshToken: 'refresh-1' }));
});

test('an error answer becomes an ApiRequestError with the server code and message', async () => {
  script = () => ({ status: 422, body: { success: false, error: { code: 'VALIDATION', message: 'Name is required' } } });
  await assert.rejects(post('/deliveries', {}), (err: unknown) => err instanceof ApiRequestError && err.code === 'VALIDATION' && err.message === 'Name is required' && err.status === 422);
});
