import { supabase } from '../lib/supabase';
import { enqueueOutboxEntry, listOutboxEntries } from '../pwa/outbox';

const HEALTH_FIELDS = 'id, farm_id, animal_id, record_date, veterinarian_id, disease_type, disease_category, symptoms, severity, medicine, dosage, route, withdrawal_days, attachment_url, notes, visit_fee, medicine_cost, payment_status, total_cost, follow_up_date, recovered_on, withdrawal_until';
const PAGE_SIZE = 1000;

function throwIfError(error) {
  if (error) throw new Error(error.message);
}

function splitCents(amount, count) {
  const cents = Math.round(Number(amount || 0) * 100);
  const each = Math.floor(cents / count);
  const remainder = cents % count;
  return Array.from({ length: count }, (_, index) => (each + (index < remainder ? 1 : 0)) / 100);
}

export async function listVeterinarians(farmId) {
  const { data, error } = await supabase.from('veterinarians')
    .select('id, name, phone, clinic, is_active')
    .eq('farm_id', farmId).is('deleted_at', null).eq('is_active', true)
    .order('name');
  throwIfError(error);
  return data ?? [];
}

export async function listHealthRecords(farmId, { animalId, from, to, includeCosts = true } = {}) {
  const fields = includeCosts
    ? HEALTH_FIELDS
    : 'id, farm_id, animal_id, record_date, veterinarian_id, disease_type, disease_category, symptoms, severity, medicine, dosage, route, withdrawal_days, attachment_url, notes, follow_up_date, recovered_on, withdrawal_until';
  const rows = [];
  try {
    for (let start = 0; ; start += PAGE_SIZE) {
      let query = supabase.from('health_records').select(fields + ', cows(name, ear_tag), veterinarians(name)')
        .eq('farm_id', farmId).order('record_date', { ascending: false }).order('id')
        .range(start, start + PAGE_SIZE - 1);
      if (animalId) query = query.eq('animal_id', animalId);
      if (from) query = query.gte('record_date', from);
      if (to) query = query.lte('record_date', to);
      const { data, error } = await query;
      throwIfError(error);
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE_SIZE) break;
    }
  } catch (error) {
    if (navigator.onLine) throw error;
  }
  const pending = (await listOutboxEntries())
    .filter((entry) => entry.kind === 'health_treatment' && entry.farm_id === farmId)
    .flatMap((entry) => entry.payload.animal_ids.map((animalId, index) => ({
      ...entry.payload.record,
      id: entry.payload.record_ids[index],
      farm_id: entry.farm_id,
      animal_id: animalId,
      record_date: entry.payload.record.record_date,
      created_at: entry.timestamp,
      pendingSync: true,
    })))
    .filter((row) => (!animalId || row.animal_id === animalId)
      && (!from || row.record_date >= from)
      && (!to || row.record_date <= to));
  const ids = new Set(rows.map((row) => row.id));
  return [...rows, ...pending.filter((row) => !ids.has(row.id))]
    .sort((a, b) => b.record_date.localeCompare(a.record_date) || String(b.created_at).localeCompare(String(a.created_at)));
}

async function createTreatmentRemote({ farmId, animalIds, record, includeCosts = true, recordIds }) {
  if (!animalIds.length) throw new Error('Choose at least one animal.');
  const amounts = [record.visit_fee, record.medicine_cost].map((value) => Number(value || 0));
  if (amounts.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error('Treatment costs must be valid non-negative amounts.');
  }
  const visitFees = splitCents(record.visit_fee, animalIds.length);
  const medicineCosts = splitCents(record.medicine_cost, animalIds.length);
  const rows = animalIds.map((animalId, index) => ({
    id: recordIds[index],
    farm_id: farmId,
    animal_id: animalId,
    record_date: record.record_date,
    veterinarian_id: record.veterinarian_id || null,
    disease_type: record.disease_type,
    disease_category: record.disease_category || null,
    symptoms: record.symptoms || null,
    severity: record.severity || null,
    medicine: record.medicine || null,
    dosage: record.dosage || null,
    route: record.route || null,
    withdrawal_days: Number(record.withdrawal_days || 0),
    attachment_url: record.attachment_url || null,
    notes: record.notes || null,
    visit_fee: visitFees[index],
    medicine_cost: medicineCosts[index],
    payment_status: record.payment_status,
    follow_up_date: record.follow_up_date || null,
    withdrawal_until: record.withdrawal_until || null,
    recovered_on: record.recovered_on || null,
  }));
  const safeFields = 'id, farm_id, animal_id, record_date, veterinarian_id, disease_type, disease_category, symptoms, severity, medicine, dosage, route, withdrawal_days, attachment_url, notes, follow_up_date, recovered_on, withdrawal_until';
  let { data: saved, error } = await supabase.from('health_records').insert(rows)
    .select(includeCosts ? HEALTH_FIELDS : safeFields);
  let alreadySaved = false;
  if (error?.code === '23505') {
    const existing = await supabase.from('health_records').select(includeCosts ? HEALTH_FIELDS : safeFields)
      .eq('farm_id', farmId).in('id', recordIds);
    if (!existing.error && existing.data?.length === recordIds.length) {
      saved = existing.data;
      error = null;
      alreadySaved = true;
    }
  }
  throwIfError(error);
  const expenses = saved.filter((item) => Number(item.total_cost) > 0).map((item) => ({
    farm_id: farmId,
    expense_date: item.record_date,
    category: 'veterinary',
    amount: item.total_cost,
    description: `Veterinary treatment: ${item.disease_type}`,
    animal_id: item.animal_id,
    source_type: 'health_record',
    source_id: item.id,
  }));
  if (expenses.length) {
    let expenseError = null;
    for (const expense of expenses) {
      const { data: existingExpense, error: findExpenseError } = await supabase.from('expenses')
        .select('id').eq('farm_id', farmId).eq('source_type', 'health_record')
        .eq('source_id', expense.source_id).is('deleted_at', null).maybeSingle();
      if (findExpenseError) {
        expenseError = findExpenseError;
        break;
      }
      const result = existingExpense
        ? await supabase.from('expenses').update({
          ...expense,
          deleted_at: null,
        }).eq('id', existingExpense.id)
        : await supabase.from('expenses').insert(expense);
      if (result.error) {
        expenseError = result.error;
        break;
      }
    }
    if (expenseError) {
      const cleanup = alreadySaved
        ? { error: null }
        : await supabase.from('health_records').delete().in('id', saved.map((item) => item.id));
      throw new Error(cleanup.error
        ? `Expense creation failed: ${expenseError.message}. Treatment rollback failed: ${cleanup.error.message}`
        : `Expense creation failed${alreadySaved ? '' : '; the treatment was rolled back'}: ${expenseError.message}`);
    }
  }
  return saved;
}

function isNetworkFailure(error) {
  return !navigator.onLine || (!error.code && /failed to fetch|network|load failed|connection/i.test(error.message || ''));
}

function pendingTreatmentRows(entry) {
  return entry.payload.animal_ids.map((animalId, index) => ({
    ...entry.payload.record,
    id: entry.payload.record_ids[index],
    farm_id: entry.farm_id,
    animal_id: animalId,
    record_date: entry.payload.record.record_date,
    created_at: entry.timestamp,
    pendingSync: true,
  }));
}

async function queueTreatment({ farmId, userId, animalIds, record, recordIds }) {
  const entry = await enqueueOutboxEntry({
    uuid: recordIds[0],
    kind: 'health_treatment',
    farm_id: farmId,
    user_id: userId,
    payload: {
      animal_ids: animalIds,
      record_ids: recordIds,
      record,
    },
  });
  return pendingTreatmentRows(entry);
}

export async function createTreatment({ farmId, userId, animalIds, record, includeCosts = true }) {
  if (!animalIds.length) throw new Error('Choose at least one animal.');
  const recordIds = animalIds.map(() => crypto.randomUUID());
  if (!navigator.onLine) return queueTreatment({ farmId, userId, animalIds, record, recordIds });
  try {
    return await createTreatmentRemote({ farmId, animalIds, record, includeCosts, recordIds });
  } catch (error) {
    if (isNetworkFailure(error)) return queueTreatment({ farmId, userId, animalIds, record, recordIds });
    throw error;
  }
}

export async function createTreatmentFromOutbox(entry) {
  return createTreatmentRemote({
    farmId: entry.farm_id,
    animalIds: entry.payload.animal_ids,
    record: entry.payload.record,
    includeCosts: false,
    recordIds: entry.payload.record_ids,
  });
}

export async function updateTreatment(id, farmId, patch, { includeCosts = true } = {}) {
  const fields = includeCosts
    ? HEALTH_FIELDS
    : 'id, farm_id, animal_id, record_date, veterinarian_id, disease_type, disease_category, symptoms, severity, medicine, dosage, route, withdrawal_days, attachment_url, notes, follow_up_date, recovered_on, withdrawal_until';
  const updates = {
    ...patch,
    follow_up_date: patch.follow_up_date || null,
    withdrawal_until: patch.withdrawal_until || null,
    withdrawal_days: Number(patch.withdrawal_days || 0),
    recovered_on: patch.recovered_on || null,
  };
  const { data: previous, error: previousError } = await supabase.from('health_records')
    .select(fields).eq('id', id).eq('farm_id', farmId).single();
  throwIfError(previousError);
  const { data: existing, error: findError } = await supabase.from('expenses')
    .select('id').eq('farm_id', farmId).eq('source_type', 'health_record')
    .eq('source_id', id).is('deleted_at', null).maybeSingle();
  throwIfError(findError);
  const { data: saved, error } = await supabase.from('health_records')
    .update(updates).eq('id', id).eq('farm_id', farmId).select(fields).single();
  throwIfError(error);
  const expense = {
    farm_id: farmId,
    expense_date: saved.record_date,
    category: 'veterinary',
    description: `Veterinary treatment: ${saved.disease_type}`,
    animal_id: saved.animal_id,
    source_type: 'health_record',
    source_id: saved.id,
  };
  try {
    if (!includeCosts) {
      if (existing) {
        const result = await supabase.from('expenses').update({
          farm_id: farmId, expense_date: saved.record_date, category: 'veterinary',
          description: expense.description, animal_id: saved.animal_id,
          source_type: 'health_record', source_id: saved.id,
        }).eq('id', existing.id);
        throwIfError(result.error);
      }
    } else if (Number(saved.total_cost) === 0) {
      if (existing) {
        const result = await supabase.from('expenses').update({ deleted_at: new Date().toISOString() }).eq('id', existing.id);
        throwIfError(result.error);
      }
    } else if (existing) {
      const result = await supabase.from('expenses').update({ ...expense, amount: saved.total_cost }).eq('id', existing.id);
      throwIfError(result.error);
    } else {
      const result = await supabase.from('expenses').insert({ ...expense, amount: saved.total_cost });
      throwIfError(result.error);
    }
  } catch (syncError) {
    const rollback = {};
    Object.keys(updates).forEach((key) => { rollback[key] = previous[key]; });
    const restored = await supabase.from('health_records').update(rollback).eq('id', id).eq('farm_id', farmId);
    throw new Error(restored.error
      ? `Treatment update failed while syncing its veterinary expense: ${syncError.message}. Record rollback failed: ${restored.error.message}`
      : `Treatment update failed while syncing its veterinary expense; the health record was restored: ${syncError.message}`);
  }
  return saved;
}

export async function deleteTreatment(id, farmId) {
  const deletedAt = new Date().toISOString();
  const { error: expenseError } = await supabase.from('expenses')
    .update({ deleted_at: deletedAt }).eq('farm_id', farmId)
    .eq('source_type', 'health_record').eq('source_id', id).is('deleted_at', null);
  throwIfError(expenseError);
  const { error } = await supabase.from('health_records').delete().eq('id', id).eq('farm_id', farmId);
  if (error) {
    const restore = await supabase.from('expenses').update({ deleted_at: null }).eq('farm_id', farmId)
      .eq('source_type', 'health_record').eq('source_id', id).eq('deleted_at', deletedAt);
    throw new Error(restore.error
      ? `Treatment deletion failed: ${error.message}. Expense restore failed: ${restore.error.message}`
      : `Treatment deletion failed; its linked expense was restored: ${error.message}`);
  }
}

export async function addVeterinarian(farmId, vet) {
  if (!vet.name.trim()) throw new Error('Enter the veterinarian name.');
  const { data, error } = await supabase.from('veterinarians')
    .insert({ farm_id: farmId, name: vet.name.trim(), phone: vet.phone.trim() || null, clinic: vet.clinic.trim() || null })
    .select('id, name, phone, clinic').single();
  throwIfError(error);
  return data;
}

export async function listHealthExpenseTotals(farmId, from, to) {
  const rows = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    let query = supabase.from('expenses')
      .select('amount, expense_date, animal_id, source_id').eq('farm_id', farmId)
      .eq('category', 'veterinary').eq('source_type', 'health_record').is('deleted_at', null)
      .order('expense_date', { ascending: false }).order('id')
      .range(start, start + PAGE_SIZE - 1);
    if (from) query = query.gte('expense_date', from);
    if (to) query = query.lte('expense_date', to);
    const { data, error } = await query;
    throwIfError(error);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}
