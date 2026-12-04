const CACHEABLE_TABLES = new Set(['cows', 'milk_records']);
const SECRET_QUERY_KEYS = /^(?:apikey|access_token|refresh_token|token|key|secret)$/i;
const DAY_MS = 24 * 60 * 60 * 1000;

function jwtSubject(request) {
  const authorization = request.headers.get('authorization') || '';
  const match = authorization.match(/^Bearer\s+([^.]+)\.([^.]+)\./i);
  if (!match) return null;

  try {
    const base64 = match[2].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64));
    return typeof payload.sub === 'string' && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}

function isWithinRecentMilkWindow(url, now) {
  const filters = url.searchParams.getAll('record_date');
  const from = filters.find((filter) => filter.startsWith('gte.'))?.slice(4);
  const to = filters.find((filter) => filter.startsWith('lte.'))?.slice(4);
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return false;

  const today = now.toISOString().slice(0, 10);
  const earliest = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * DAY_MS).toISOString().slice(0, 10);
  const fromTime = Date.parse(`${from}T00:00:00Z`);
  const toTime = Date.parse(`${to}T00:00:00Z`);
  return from >= earliest && from <= to && to <= today && toTime - fromTime < 30 * DAY_MS;
}

export function createSafeReadCacheKey(request, supabaseOrigin, now = new Date()) {
  if (request.method !== 'GET' || !supabaseOrigin) return null;

  const url = new URL(request.url);
  let base;
  try {
    base = new URL(supabaseOrigin);
  } catch {
    return null;
  }
  if (url.origin !== base.origin || !url.pathname.startsWith(`${base.pathname.replace(/\/$/, '')}/rest/v1/`)) return null;

  const table = url.pathname.split('/').pop();
  if (!CACHEABLE_TABLES.has(table)) return null;
  if (table === 'milk_records' && !isWithinRecentMilkWindow(url, now)) return null;

  const userId = jwtSubject(request);
  if (!userId) return null;

  url.username = '';
  url.password = '';
  for (const key of [...url.searchParams.keys()]) {
    if (SECRET_QUERY_KEYS.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.set('__dairyfarm_user', userId);

  const headers = new Headers();
  const accept = request.headers.get('accept');
  const acceptProfile = request.headers.get('accept-profile');
  if (accept) headers.set('accept', accept);
  if (acceptProfile) headers.set('accept-profile', acceptProfile);
  return new Request(url, { method: 'GET', headers });
}
