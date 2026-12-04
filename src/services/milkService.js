import { supabase } from '../lib/supabase';
import { enqueueOutboxEntry, listOutboxEntries, updateOutboxEntry } from '../pwa/outbox';

export const MILK_SELECT = 'id, farm_id, cow_id, session, quantity, record_date, notes, created_at, updated_at, cows(name, ear_tag)';
const PAGE = 1000; // Supabase returns at most 1000 rows per request, so we page through

const normalize = (r) => ({ ...r, quantity: Number(r.quantity) });

function toError(error) {
  const e = new Error(
    error.code === '23505' ? 'A record already exists for this cow, date and session.'
    : error.code === '23514' ? 'This entry is not allowed. Please check the details and try again.'
    : error.message
  );
  e.code = error.code;
  return e;
}

function applyFilters(q, f = {}) {
  if (f.cowId) q = q.eq('cow_id', f.cowId);
  if (f.cowIds) q = q.in('cow_id', f.cowIds);
  if (f.session) q = q.eq('session', f.session);
  if (f.from) q = q.gte('record_date', f.from);
  if (f.to) q = q.lte('record_date', f.to);
  return q;
}

/** Every record matching the filters (loops over pages of 1000). */
export async function fetchAllRecords(farmId, filters = {}, columns = MILK_SELECT) {
  if (filters.cowIds && filters.cowIds.length === 0) return [];
  const out = [];
  try {
    for (let start = 0; ; start += PAGE) {
      const q = applyFilters(supabase.from('milk_records').select(columns).eq('farm_id', farmId), filters)
        .order('record_date', { ascending: true })
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(start, start + PAGE - 1);
      const { data, error } = await q;
      if (error) throw toError(error);
      out.push(...data);
      if (data.length < PAGE) break;
    }
  } catch (error) {
    if (navigator.onLine) throw error;
  }
  return mergePending(out.map(normalize), await pendingMilkRecords(farmId, filters));
}

/** One page of the Milk Records table plus the total row count. */
export async function listRecordsPage(farmId, filters, { page, pageSize, ascending }) {
  if (filters.cowIds && filters.cowIds.length === 0) return { rows: [], count: 0 };
  const q = applyFilters(supabase.from('milk_records').select(MILK_SELECT, { count: 'exact' }).eq('farm_id', farmId), filters)
    .order('record_date', { ascending })
    .order('created_at', { ascending })
    .order('id', { ascending: true })
    .range(page * pageSize, page * pageSize + pageSize - 1);
  const { data, error, count } = await q;
  if (error) throw toError(error);
  return { rows: data.map(normalize), count: count ?? 0 };
}

export async function listRecentRecords(farmId, limit = 8) {
  const { data, error } = await supabase.from('milk_records').select(MILK_SELECT).eq('farm_id', farmId)
    .order('record_date', { ascending: false }).order('created_at', { ascending: false }).limit(limit);
  if (error) throw toError(error);
  const rows = mergePending(data.map(normalize), await pendingMilkRecords(farmId));
  return rows.sort((a, b) => b.record_date.localeCompare(a.record_date) || String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, limit);
}

export async function findRecord(cowId, date, session) {
  const { data, error } = await supabase.from('milk_records').select(MILK_SELECT)
    .eq('cow_id', cowId).eq('record_date', date).eq('session', session).maybeSingle();
  if (error) throw toError(error);
  return data ? normalize(data) : null;
}

function isNetworkFailure(error) {
  return !navigator.onLine || (!error.code && /failed to fetch|network|load failed|connection/i.test(error.message || ''));
}

function mergePending(rows, pending) {
  const ids = new Set(rows.map((row) => row.id));
  return [...rows, ...pending.filter((row) => !ids.has(row.id))]
    .sort((a, b) => a.record_date.localeCompare(b.record_date) || String(a.created_at).localeCompare(String(b.created_at)));
}

async function pendingMilkRecords(farmId, filters = {}) {
  const entries = await listOutboxEntries();
  return entries
    .filter((entry) => entry.kind === 'milk_record' && entry.farm_id === farmId)
    .map((entry) => ({
      ...entry.payload,
      id: entry.uuid,
      farm_id: entry.farm_id,
      created_at: entry.timestamp,
      pendingSync: true,
    }))
    .filter((row) => (!filters.cowId || row.cow_id === filters.cowId)
      && (!filters.cowIds || filters.cowIds.includes(row.cow_id))
      && (!filters.session || row.session === filters.session)
      && (!filters.from || row.record_date >= filters.from)
      && (!filters.to || row.record_date <= filters.to));
}

export async function updatePendingMilkRecord(uuid, patch) {
  const entry = (await listOutboxEntries()).find((item) => item.uuid === uuid && item.kind === 'milk_record');
  if (!entry) throw new Error('The offline milk record is no longer available.');
  const safePatch = {};
  if (patch.quantity !== undefined) safePatch.quantity = patch.quantity;
  if (patch.notes !== undefined) safePatch.notes = patch.notes;
  const updated = { ...entry, payload: { ...entry.payload, ...safePatch }, status: 'pending', error: null };
  await updateOutboxEntry(updated);
  return {
    ...updated.payload,
    id: updated.uuid,
    farm_id: updated.farm_id,
    created_at: updated.timestamp,
    pendingSync: true,
  };
}

async function createRecordRemote(rec) {
  const { data, error } = await supabase.from('milk_records').insert(rec).select(MILK_SELECT).single();
  if (error?.code === '23505' && rec.id) {
    const existing = await supabase.from('milk_records').select(MILK_SELECT)
      .eq('farm_id', rec.farm_id).eq('id', rec.id).maybeSingle();
    if (!existing.error && existing.data) return normalize(existing.data);
  }
  if (error) throw toError(error);
  return normalize(data);
}

async function queueMilkRecord(rec) {
  const entry = await enqueueOutboxEntry({
    uuid: rec.id,
    kind: 'milk_record',
    farm_id: rec.farm_id,
    user_id: rec.user_id,
    payload: rec,
  });
  return { ...rec, id: entry.uuid, created_at: entry.timestamp, pendingSync: true };
}

export async function createRecord(rec) {
  const { user_id: userId, ...recordFields } = rec;
  const record = { ...recordFields, id: rec.id || crypto.randomUUID() };
  if (!navigator.onLine) return queueMilkRecord({ ...record, user_id: userId });
  try {
    return await createRecordRemote(record);
  } catch (error) {
    if (isNetworkFailure(error)) return queueMilkRecord({ ...record, user_id: userId });
    throw error;
  }
}

export async function createRecordFromOutbox(record) {
  return createRecordRemote(record);
}

export async function updateRecord(id, patch) {
  const { data, error } = await supabase.from('milk_records').update(patch).eq('id', id).select(MILK_SELECT).single();
  if (error) throw toError(error);
  return normalize(data);
}

export async function deleteRecord(id) {
  const { error } = await supabase.from('milk_records').delete().eq('id', id);
  if (error) throw toError(error);
}
