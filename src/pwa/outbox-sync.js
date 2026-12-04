import { createRecordFromOutbox } from '../services/milkService';
import { createTreatmentFromOutbox } from '../services/healthService';
import { listOutboxEntries, removeOutboxEntry, updateOutboxEntry } from './outbox';
import { processOutboxEntries } from './outbox-sync-core';

let activeSync;

async function syncEntry(entry) {
  if (entry.kind === 'milk_record') {
    await createRecordFromOutbox({ ...entry.payload, id: entry.uuid, farm_id: entry.farm_id });
    return;
  }
  if (entry.kind === 'health_treatment') {
    await createTreatmentFromOutbox(entry);
    return;
  }
  throw new Error('This queued record type is not supported.');
}

export async function syncOutbox({ userId, farmId }) {
  if (!userId || !farmId || !navigator.onLine) return { state: 'offline' };
  if (activeSync) return activeSync;

  activeSync = (async () => {
    const entries = await listOutboxEntries();
    return processOutboxEntries(entries, {
      userId,
      farmId,
      syncRecord: syncEntry,
      updateEntry: updateOutboxEntry,
      removeEntry: removeOutboxEntry,
      online: navigator.onLine,
    });
  })();

  try {
    return await activeSync;
  } finally {
    activeSync = null;
  }
}

export async function requestOutboxBackgroundSync() {
  if (!navigator.onLine || !('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.ready;
  if (registration.sync?.register) await registration.sync.register('dairyfarm-outbox');
}
