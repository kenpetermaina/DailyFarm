import test from 'node:test';
import assert from 'node:assert/strict';
import { createSafeReadCacheKey } from '../src/pwa/cache-policy.js';
import { createOutboxEntry } from '../src/pwa/outbox.js';
import { processOutboxEntries } from '../src/pwa/outbox-sync-core.js';
import { clearPwaStorage } from '../src/pwa/cleanup.js';

const supabaseOrigin = 'https://farm-example.supabase.co';
const userId = 'c0ffee00-1111-4222-8333-123456789abc';
const today = new Date('2026-07-02T12:00:00.000Z');

function authHeader() {
  const payload = Buffer.from(JSON.stringify({ sub: userId })).toString('base64url');
  return `Bearer header.${payload}.signature`;
}

function request(path, { headers = {}, method = 'GET' } = {}) {
  return new Request(`${supabaseOrigin}${path}`, {
    method,
    headers: { authorization: authHeader(), apikey: 'test-secret', ...headers },
  });
}

test('only herd reads and explicitly bounded recent milk reads have cache keys', () => {
  assert.ok(createSafeReadCacheKey(request('/rest/v1/cows?select=*'), supabaseOrigin, today));
  assert.ok(createSafeReadCacheKey(request(
    '/rest/v1/milk_records?select=*&record_date=gte.2026-06-03&record_date=lte.2026-07-02',
  ), supabaseOrigin, today));
  assert.equal(createSafeReadCacheKey(request('/rest/v1/milk_records?select=*'), supabaseOrigin, today), null);
  assert.equal(createSafeReadCacheKey(request(
    '/rest/v1/milk_records?record_date=gte.2026-05-01&record_date=lte.2026-07-02',
  ), supabaseOrigin, today), null);
});

test('auth, worker, signed-photo, audit and financial requests cannot enter the cache route', () => {
  const sensitivePaths = [
    '/auth/v1/token?grant_type=password',
    '/rest/v1/farm_workers?select=*',
    '/storage/v1/object/sign/worker-ids/farm/worker/front.jpg?token=secret',
    '/rest/v1/audit_log?select=*',
    '/rest/v1/expenses?select=*',
    '/rest/v1/customers?select=*',
  ];
  for (const path of sensitivePaths) {
    assert.equal(createSafeReadCacheKey(request(path), supabaseOrigin, today), null, path);
  }
});

test('cache keys partition by user and omit request credentials', () => {
  const key = createSafeReadCacheKey(request(
    '/rest/v1/cows?select=*&apikey=query-secret&access_token=url-secret',
    { headers: { cookie: 'session-secret' } },
  ), supabaseOrigin, today);

  assert.ok(key);
  assert.equal(key.headers.has('authorization'), false);
  assert.equal(key.headers.has('apikey'), false);
  assert.equal(key.headers.has('cookie'), false);
  assert.equal(key.url.includes('query-secret'), false);
  assert.equal(key.url.includes('url-secret'), false);
  assert.equal(new URL(key.url).searchParams.get('__dairyfarm_user'), userId);
});

test('write methods and other Supabase origins are never cacheable', () => {
  assert.equal(createSafeReadCacheKey(request('/rest/v1/cows', { method: 'POST' }), supabaseOrigin, today), null);
});

test('outbox serialization excludes money, attachments, worker data and unsupported record types', () => {
  const milk = createOutboxEntry({
    uuid: userId,
    kind: 'milk_record',
    farm_id: 'farm-1',
    user_id: userId,
    payload: {
      cow_id: 'cow-1', session: 'MORNING', quantity: 5, record_date: '2026-07-02',
      amount: 900, visit_fee: 300, id_number: '1234', attachment_url: 'https://storage/sign/token',
    },
  });
  assert.deepEqual(milk.payload, {
    cow_id: 'cow-1', session: 'MORNING', quantity: 5, record_date: '2026-07-02',
  });
  assert.throws(() => createOutboxEntry({
    uuid: userId, kind: 'worker_record', farm_id: 'farm-1', user_id: userId, payload: {},
  }), /cannot be saved offline/);

  const treatment = createOutboxEntry({
    uuid: userId,
    kind: 'health_treatment',
    farm_id: 'farm-1',
    user_id: userId,
    payload: {
      animal_ids: ['cow-1'], record_ids: [userId],
      record: {
        record_date: '2026-07-02', disease_type: 'Mastitis', visit_fee: 200,
        medicine_cost: 80, payment_status: 'paid', total_cost: 280,
        attachment_url: 'https://storage/sign/token', notes: 'Treatment notes',
      },
    },
  });
  assert.equal(treatment.payload.record.disease_type, 'Mastitis');
  assert.equal(treatment.payload.record.notes, 'Treatment notes');
  for (const key of ['visit_fee', 'medicine_cost', 'payment_status', 'total_cost', 'attachment_url']) {
    assert.equal(key in treatment.payload.record, false);
  }
});

test('outbox sync preserves insertion order', async () => {
  const entries = [
    { uuid: 'first', farm_id: 'farm-1', user_id: userId, status: 'pending' },
    { uuid: 'second', farm_id: 'farm-1', user_id: userId, status: 'pending' },
  ];
  const synced = [];
  const removed = [];
  const result = await processOutboxEntries(entries, {
    userId, farmId: 'farm-1', syncRecord: async (entry) => synced.push(entry.uuid),
    updateEntry: async () => {}, removeEntry: async (uuid) => removed.push(uuid),
  });
  assert.equal(result.state, 'complete');
  assert.deepEqual(synced, ['first', 'second']);
  assert.deepEqual(removed, ['first', 'second']);
});

test('network retries reuse the same UUID and server conflicts remain for attention', async () => {
  const entry = { uuid: 'stable-id', farm_id: 'farm-1', user_id: userId, status: 'pending' };
  let stored = entry;
  const attempted = [];
  const updates = [];
  const removals = [];
  await processOutboxEntries([stored], {
    userId, farmId: 'farm-1',
    syncRecord: async (item) => { attempted.push(item.uuid); throw new TypeError('Failed to fetch'); },
    updateEntry: async (item) => { stored = item; updates.push(item.status); },
    removeEntry: async (uuid) => removals.push(uuid),
  });
  assert.equal(stored.status, 'pending');
  await processOutboxEntries([stored], {
    userId, farmId: 'farm-1',
    syncRecord: async (item) => { attempted.push(item.uuid); },
    updateEntry: async (item) => { stored = item; },
    removeEntry: async (uuid) => removals.push(uuid),
  });
  assert.deepEqual(attempted, ['stable-id', 'stable-id']);
  assert.deepEqual(removals, ['stable-id']);

  let attention;
  const conflict = Object.assign(new Error('Duplicate record'), { code: '23505' });
  await processOutboxEntries([entry], {
    userId, farmId: 'farm-1', syncRecord: async () => { throw conflict; },
    updateEntry: async (item) => { attention = item; },
    removeEntry: async () => assert.fail('Conflicting outbox data must not be deleted'),
  });
  assert.equal(attention.status, 'needs_attention');
  assert.match(attention.error, /Duplicate record/);
});

test('logout cleanup removes caches, IndexedDB databases and push subscriptions', async () => {
  const original = {};
  for (const key of ['navigator', 'caches', 'indexedDB']) {
    original[key] = Object.getOwnPropertyDescriptor(globalThis, key);
  }
  const deletedCaches = [];
  const deletedDatabases = [];
  let unsubscribed = 0;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        getRegistrations: async () => [{
          pushManager: {
            getSubscription: async () => ({ unsubscribe: async () => { unsubscribed += 1; } }),
          },
        }],
      },
    },
  });
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      keys: async () => ['precache', 'dairyfarm-readonly-v1'],
      delete: async (name) => { deletedCaches.push(name); return true; },
    },
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      databases: async () => [{ name: 'dairyfarm-offline-v1' }, { name: 'workbox-expiration' }],
      deleteDatabase: (name) => {
        deletedDatabases.push(name);
        const request = {};
        queueMicrotask(() => request.onsuccess());
        return request;
      },
    },
  });
  try {
    await clearPwaStorage();
    assert.deepEqual(deletedCaches, ['precache', 'dairyfarm-readonly-v1']);
    assert.deepEqual(deletedDatabases, ['dairyfarm-offline-v1', 'workbox-expiration']);
    assert.equal(unsubscribed, 1);
  } finally {
    for (const key of Object.keys(original)) {
      if (original[key]) Object.defineProperty(globalThis, key, original[key]);
      else delete globalThis[key];
    }
  }
  assert.equal(createSafeReadCacheKey(request('/rest/v1/cows'), 'https://other.supabase.co', today), null);
  assert.equal(createSafeReadCacheKey(
    new Request(`${supabaseOrigin}/rest/v1/cows`),
    supabaseOrigin,
    today,
  ), null);
});
