function isNetworkFailure(error, online) {
  return !online
    || error instanceof TypeError
    || /failed to fetch|network error|load failed/i.test(error.message || '');
}

export async function processOutboxEntries(entries, { userId, farmId, syncRecord, updateEntry, removeEntry, online = true }) {
  if (!userId || !farmId || !online) return { state: 'offline' };
  for (const entry of entries) {
    if (entry.status === 'needs_attention') break;
    if (entry.user_id !== userId || entry.farm_id !== farmId) {
      await updateEntry({
        ...entry,
        status: 'needs_attention',
        error: 'Sign in to the farm that created this record.',
      });
      break;
    }

    await updateEntry({ ...entry, status: 'syncing', error: null });
    try {
      await syncRecord(entry);
      await removeEntry(entry.uuid);
    } catch (error) {
      if (isNetworkFailure(error, online)) {
        await updateEntry({ ...entry, status: 'pending', error: null });
        return { state: 'waiting' };
      }
      await updateEntry({
        ...entry,
        status: 'needs_attention',
        error: (error.message || 'The server rejected this record.').slice(0, 240),
      });
      return { state: 'needs_attention' };
    }
  }
  return { state: 'complete' };
}
