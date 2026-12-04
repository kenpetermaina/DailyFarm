import { supabase } from '../lib/supabase';

const WORKER_FIELDS = 'id, farm_id, user_id, full_name, date_of_birth, age_estimate, phone, location, id_number, id_photo_front_path, id_photo_back_path, job_title, start_date, status, monthly_pay, emergency_contact_name, emergency_contact_phone, notes, created_by, created_at, updated_at, deleted_at';

export class WorkerAuditError extends Error {
  constructor(message, worker = null, workerRemoved = false) {
    super(message);
    this.name = 'WorkerAuditError';
    this.committed = true;
    this.worker = worker;
    this.workerRemoved = workerRemoved;
  }
}

function fail(error, fallback = 'The worker could not be saved.', duplicateId = false) {
  if (!error) return;
  if (duplicateId && error.code === '23505') throw new Error('That ID number is already used by a worker on this farm.');
  throw new Error(error.message || fallback);
}

async function audit(farmId, workerId, action, changedFields = []) {
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  fail(userError, 'Could not verify the current user for the audit record.');
  const { error } = await supabase.from('audit_log').insert({
    farm_id: farmId,
    user_id: user.id,
    action,
    entity: 'worker',
    entity_id: workerId,
    old_values: {},
    new_values: { changed_fields: changedFields },
    created_at: new Date().toISOString(),
  });
  fail(error, 'The worker was saved, but its audit record could not be written.');
}

export async function listWorkers(farmId, status = 'all') {
  let query = supabase.from('farm_workers')
    .select('id, full_name, id_number, phone, location, job_title, start_date, status, date_of_birth, age_estimate')
    .eq('farm_id', farmId).is('deleted_at', null).order('full_name');
  if (status !== 'all') query = query.eq('status', status);
  const { data, error } = await query;
  fail(error, 'Workers could not be loaded.');
  return data ?? [];
}

export async function getWorker(farmId, workerId, includePay = false) {
  const fields = includePay ? WORKER_FIELDS : WORKER_FIELDS.replace(', monthly_pay', '');
  const { data, error } = await supabase.from('farm_workers').select(fields)
    .eq('farm_id', farmId).eq('id', workerId).is('deleted_at', null).maybeSingle();
  fail(error, 'Worker details could not be loaded.');
  return data;
}

export async function hasDuplicateWorkerId(farmId, idNumber, workerId) {
  if (!idNumber?.trim()) return false;
  let query = supabase.from('farm_workers').select('id').eq('farm_id', farmId)
    .eq('id_number', idNumber.trim());
  if (workerId) query = query.neq('id', workerId);
  const { data, error } = await query.maybeSingle();
  fail(error, 'The ID number could not be checked.');
  return Boolean(data);
}

export async function saveWorker(farmId, userId, workerId, values, includePay = false) {
  const payload = {
    farm_id: farmId,
    full_name: values.full_name.trim(),
    date_of_birth: values.date_of_birth || null,
    age_estimate: values.age_estimate === '' ? null : values.age_estimate,
    id_number: values.id_number?.trim() || null,
    phone: values.phone?.trim() || null,
    location: values.location?.trim() || null,
    job_title: values.job_title || null,
    start_date: values.start_date || null,
    status: values.status || 'active',
    emergency_contact_name: values.emergency_contact_name?.trim() || null,
    emergency_contact_phone: values.emergency_contact_phone?.trim() || null,
    notes: values.notes?.trim() || null,
  };
  if (includePay) payload.monthly_pay = values.monthly_pay === '' ? null : values.monthly_pay;
  const selectedFields = includePay ? WORKER_FIELDS : WORKER_FIELDS.replace(', monthly_pay', '');
  const mutableFields = Object.keys(payload).filter((field) => field !== 'farm_id');
  let previous = null;
  if (workerId) {
    const { data, error } = await supabase.from('farm_workers').select(mutableFields.join(','))
      .eq('farm_id', farmId).eq('id', workerId).maybeSingle();
    fail(error, 'The worker could not be loaded before editing.');
    if (!data) throw new Error('Worker not found.');
    previous = data;
  }
  let result;
  if (workerId) {
    result = await supabase.from('farm_workers').update(payload).eq('farm_id', farmId).eq('id', workerId).select(selectedFields).single();
  } else {
    result = await supabase.from('farm_workers').insert({ ...payload, created_by: userId }).select(selectedFields).single();
  }
  fail(result.error, 'The worker could not be saved.', true);
  const changedFields = previous
    ? mutableFields.filter((field) => JSON.stringify(previous[field] ?? null) !== JSON.stringify(payload[field] ?? null))
    : mutableFields;
  try { await audit(farmId, result.data.id, workerId ? 'worker_updated' : 'worker_created', changedFields); }
  catch (error) { throw new WorkerAuditError(error.message, result.data); }
  return result.data;
}

export async function updateWorkerPhotoPath(farmId, workerId, side, path) {
  const column = side === 'front' ? 'id_photo_front_path' : 'id_photo_back_path';
  const { error } = await supabase.from('farm_workers').update({ [column]: path })
    .eq('farm_id', farmId).eq('id', workerId);
  fail(error, 'The photo uploaded, but its path could not be saved.');
  try { await audit(farmId, workerId, `worker_id_photo_${side}_replaced`, [column]); }
  catch (auditError) { throw new WorkerAuditError(auditError.message); }
}

export async function setWorkerStatus(farmId, workerId, status, includePay = false) {
  const fields = includePay ? WORKER_FIELDS : WORKER_FIELDS.replace(', monthly_pay', '');
  const { data, error } = await supabase.from('farm_workers').update({ status })
    .eq('farm_id', farmId).eq('id', workerId).select(fields).single();
  fail(error, 'The worker status could not be changed.');
  try { await audit(farmId, workerId, status === 'inactive' ? 'worker_deactivated' : 'worker_activated', ['status']); }
  catch (auditError) { throw new WorkerAuditError(auditError.message, data); }
  return data;
}

export async function softDeleteWorker(farmId, workerId) {
  const { error } = await supabase.from('farm_workers').update({ deleted_at: new Date().toISOString() })
    .eq('farm_id', farmId).eq('id', workerId);
  fail(error, 'The worker could not be removed.');
  try { await audit(farmId, workerId, 'worker_removed', ['deleted_at']); }
  catch (auditError) { throw new WorkerAuditError(auditError.message, null, true); }
}

export async function compressWorkerIdImage(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG or WebP image.');
  }
  if (file.size > 5 * 1024 * 1024) throw new Error('ID photos must be 5 MB or smaller.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let quality = 0.82;
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  while (blob && blob.size > 1024 * 1024 && quality > 0.42) {
    quality -= 0.1;
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  }
  if (!blob) throw new Error('This image could not be compressed.');
  return new File([blob], 'worker-id.jpg', { type: 'image/jpeg' });
}

export async function uploadWorkerId(farmId, workerId, side, file) {
  if (file.type !== 'image/jpeg' || file.size > 5 * 1024 * 1024) {
    throw new Error('Photo not uploaded - Retry');
  }
  const path = `${farmId}/${workerId}/${side}.jpg`;
  const { error } = await supabase.storage.from('worker-ids').upload(path, file, {
    contentType: 'image/jpeg', upsert: true, cacheControl: '0',
  });
  fail(error, 'Photo not uploaded - Retry');
  await updateWorkerPhotoPath(farmId, workerId, side, path);
  return path;
}

export async function createWorkerIdSignedUrl(farmId, workerId, path, side) {
  if (!path?.startsWith(`${farmId}/${workerId}/`)) throw new Error('The ID photo path is invalid.');
  const { data, error } = await supabase.storage.from('worker-ids').createSignedUrl(path, 60);
  fail(error, 'The ID photo could not be opened.');
  await audit(farmId, workerId, `worker_id_photo_${side}_viewed`);
  return data.signedUrl;
}

export async function removeWorkerIdPhoto(farmId, workerId, side, path) {
  if (!path?.startsWith(`${farmId}/${workerId}/`)) throw new Error('The ID photo path is invalid.');
  const { error: storageError } = await supabase.storage.from('worker-ids').remove([path]);
  fail(storageError, 'ID photo could not be deleted.');
  const column = side === 'front' ? 'id_photo_front_path' : 'id_photo_back_path';
  const { error } = await supabase.from('farm_workers').update({ [column]: null })
    .eq('farm_id', farmId).eq('id', workerId);
  fail(error, 'The ID photo was deleted, but its record could not be updated.');
  try { await audit(farmId, workerId, `worker_id_photo_${side}_deleted`, [column]); }
  catch (auditError) { throw new WorkerAuditError(auditError.message); }
}

export async function removeWorkerIdPhotos(farmId, workerId, paths) {
  const existing = paths.filter(Boolean);
  if (!existing.length) return;
  if (existing.some((path) => !path.startsWith(`${farmId}/${workerId}/`))) {
    throw new Error('The ID photo path is invalid.');
  }
  const { error } = await supabase.storage.from('worker-ids').remove(existing);
  fail(error, 'ID photos could not be deleted.');
  const photoFields = {};
  if (paths[0]) photoFields.id_photo_front_path = null;
  if (paths[1]) photoFields.id_photo_back_path = null;
  const { error: updateError } = await supabase.from('farm_workers').update(photoFields)
    .eq('farm_id', farmId).eq('id', workerId);
  fail(updateError, 'ID photos were deleted, but their stored paths could not be cleared.');
  const auditResults = await Promise.allSettled(['front', 'back'].map((side, index) => {
    if (!paths[index]) return Promise.resolve();
    const column = side === 'front' ? 'id_photo_front_path' : 'id_photo_back_path';
    return audit(farmId, workerId, `worker_id_photo_${side}_deleted`, [column]);
  }));
  const auditFailure = auditResults.find((result) => result.status === 'rejected');
  if (auditFailure) {
    throw new WorkerAuditError(`ID photos were deleted, but an audit record could not be written: ${auditFailure.reason.message}`);
  }
}
