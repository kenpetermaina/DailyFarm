import { closeOutboxDatabase } from './outbox.js';

function deleteDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error || new Error(`Could not delete IndexedDB database "${name}".`));
    request.onblocked = () => reject(new Error(`IndexedDB database "${name}" is still in use.`));
  });
}

export async function clearPwaStorage() {
  closeOutboxDatabase();

  if ('serviceWorker' in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map(async (registration) => {
      if (!registration.pushManager) return;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) await subscription.unsubscribe();
    }));
  }

  if ('caches' in globalThis) {
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  }

  if ('indexedDB' in globalThis) {
    const databases = typeof indexedDB.databases === 'function'
      ? await indexedDB.databases()
      : [{ name: 'dairyfarm-offline-v1' }, { name: 'workbox-expiration' }];
    await Promise.all(databases.map(({ name }) => name && deleteDatabase(name)));
  }
}
