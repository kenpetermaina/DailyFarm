import { supabase } from '../lib/supabase';

function toError(error) {
  const e = new Error(error.code === '23505' ? 'Another cow on your farm already uses this ear tag.' : error.message);
  e.code = error.code;
  return e;
}

export async function listCows(farmId) {
  const { data, error } = await supabase.from('cows').select('*').eq('farm_id', farmId).order('name', { ascending: true });
  if (error) throw toError(error);
  return data;
}

export async function getCow(id) {
  const { data, error } = await supabase.from('cows').select('*').eq('id', id).maybeSingle();
  if (error) throw toError(error);
  return data;
}

export async function createCow(cow) {
  const { data, error } = await supabase.from('cows').insert(cow).select().single();
  if (error) throw toError(error);
  return data;
}

export async function updateCow(id, patch) {
  const { data, error } = await supabase.from('cows').update(patch).eq('id', id).select().single();
  if (error) throw toError(error);
  return data;
}

export async function listAnimalEvents(farmId, { animalId, eventType, page = 0, pageSize = 25 } = {}) {
  let query = supabase.from('animal_events')
    .select('*, cows(name, ear_tag)', { count: 'exact' })
    .eq('farm_id', farmId)
    .is('deleted_at', null)
    .order('event_date', { ascending: false })
    .order('created_at', { ascending: false })
    .range(page * pageSize, page * pageSize + pageSize - 1);
  if (animalId) query = query.eq('animal_id', animalId);
  if (eventType) query = query.eq('event_type', eventType);
  const { data, error, count } = await query;
  if (error) throw toError(error);
  return { rows: data, count: count ?? 0 };
}

export async function listAnimalEventDates(farmId, from) {
  const rows = [];
  const pageSize = 1000;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await supabase.from('animal_events')
      .select('event_type, event_date')
      .eq('farm_id', farmId)
      .is('deleted_at', null)
      .gte('event_date', from)
      .order('event_date', { ascending: true })
      .range(start, start + pageSize - 1);
    if (error) throw toError(error);
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

export async function recordAnimalEvent(event) {
  const { data, error } = await supabase.rpc('record_animal_event', { p_event: event });
  if (error) throw toError(error);
  return data;
}

export async function undoAnimalEvent(eventId) {
  const { error } = await supabase.rpc('undo_animal_event', { p_event_id: eventId });
  if (error) throw toError(error);
}

/** Uploads a photo to <farm_id>/<random>.<ext> and returns its public URL. */
export async function uploadCowPhoto(farmId, file) {
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `${farmId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from('cow-photos').upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
  return supabase.storage.from('cow-photos').getPublicUrl(path).data.publicUrl;
}
