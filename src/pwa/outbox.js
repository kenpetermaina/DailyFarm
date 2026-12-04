const DB_NAME = 'dairyfarm-offline-v1';
const STORE_NAME = 'outbox';

const MILK_FIELDS = ['cow_id', 'session', 'quantity', 'record_date', 'notes'];
const TREATMENT_FIELDS = [
  'record_date', 'veterinarian_id', 'disease_type', 'disease_category', 'symptoms',
  'severity', 'medicine', 'dosage', 'route', 'withdrawal_days', 'follow_up_date',
  'withdrawal_until', 'recovered_on', 'notes',
];

let databasePromise;
let database;

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) {
          const store = request.result.createObjectStore(STORE_NAME, { keyPath: 'uuid' });
          store.createIndex('timestamp', 'timestamp');
        }
      };
      request.onsuccess = () => {
        database = request.result;
        database.onversionchange = () => closeOutboxDatabase();
        resolve(database);
      };
      request.onerror = () => reject(request.error || new Error('Could not open offline records.'));
      request.onblocked = () => reject(new Error('Offline records are being used by another app tab.'));
    }).catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

function transactionComplete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Could not save offline records.'));
    transaction.onabort = () => reject(transaction.error || new Error('Offline record save was cancelled.'));
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not read offline records.'));
  });
}

function pickFields(value, fields) {
  return fields.reduce((picked, field) => {
    if (value[field] !== undefined) picked[field] = value[field];
    return picked;
  }, {});
}

export function createOutboxEntry({ uuid = crypto.randomUUID(), kind, farm_id, user_id, payload, timestamp = new Date().toISOString() }) {
  if (!['milk_record', 'health_treatment'].includes(kind)) {
    throw new Error('This record type cannot be saved offline.');
  }
  if (!farm_id || !user_id || !payload || typeof payload !== 'object') {
    throw new Error('The offline record is missing its farm, user or payload.');
  }

  let safePayload;
  if (kind === 'milk_record') {
    safePayload = pickFields(payload, MILK_FIELDS);
  } else {
    const animalIds = [...new Set(payload.animal_ids || [])];
    const recordIds = payload.record_ids || [];
    if (!animalIds.length || animalIds.length !== recordIds.length) {
      throw new Error('The offline treatment must have a record ID for each animal.');
    }
    safePayload = {
      animal_ids: animalIds,
      record_ids: [...recordIds],
      record: pickFields(payload.record || {}, TREATMENT_FIELDS),
    };
  }

  return {
    uuid,
    kind,
    farm_id,
    user_id,
    timestamp,
    status: 'pending',
    payload: safePayload,
    error: null,
  };
}

export async function enqueueOutboxEntry(input) {
  const entry = createOutboxEntry(input);
  const db = await openDatabase();
  const transaction = db.transaction(STORE_NAME, 'readwrite');
  transaction.objectStore(STORE_NAME).add(entry);
  await transactionComplete(transaction);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('dairyfarm:outbox-changed'));
  return entry;
}

export async function listOutboxEntries() {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_NAME, 'readonly');
  const entries = await requestResult(transaction.objectStore(STORE_NAME).getAll());
  await transactionComplete(transaction);
  return entries.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export async function updateOutboxEntry(entry) {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_NAME, 'readwrite');
  transaction.objectStore(STORE_NAME).put(entry);
  await transactionComplete(transaction);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('dairyfarm:outbox-changed'));
}

export async function removeOutboxEntry(uuid) {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_NAME, 'readwrite');
  transaction.objectStore(STORE_NAME).delete(uuid);
  await transactionComplete(transaction);
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('dairyfarm:outbox-changed'));
}

export function closeOutboxDatabase() {
  if (database) database.close();
  database = null;
  databasePromise = null;
}
