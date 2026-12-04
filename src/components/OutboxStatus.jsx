import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { listCows } from '../services/cowService';
import { createOutboxEntry, listOutboxEntries, removeOutboxEntry, updateOutboxEntry } from '../pwa/outbox';
import { requestOutboxBackgroundSync, syncOutbox } from '../pwa/outbox-sync';

function OutboxCorrection({ entry, cows, onCancel, onSave }) {
  const [payload, setPayload] = useState(entry.payload);
  const setMilkField = (field) => (event) => {
    setPayload((current) => ({ ...current, [field]: event.target.value }));
  };
  const setTreatmentField = (field) => (event) => {
    setPayload((current) => ({ ...current, record: { ...current.record, [field]: event.target.value } }));
  };

  return (
    <form className="outbox-correction" onSubmit={(event) => { event.preventDefault(); onSave(payload); }}>
      <strong>Fix {entry.kind === 'milk_record' ? 'milk record' : 'treatment'}</strong>
      {entry.kind === 'milk_record' ? (
        <>
          <label>Cow
            <select className="input" value={payload.cow_id} onChange={setMilkField('cow_id')} required>
              {!cows.some((cow) => cow.id === payload.cow_id) && <option value={payload.cow_id}>Current animal</option>}
              {cows.map((cow) => <option value={cow.id} key={cow.id}>{cow.name} ({cow.ear_tag})</option>)}
            </select>
          </label>
          <label>Session
            <select className="input" value={payload.session} onChange={setMilkField('session')} required>
              <option value="MORNING">Morning</option><option value="LUNCH">Lunch</option><option value="EVENING">Evening</option>
            </select>
          </label>
          <label>Date <input className="input" type="date" value={payload.record_date} onChange={setMilkField('record_date')} required /></label>
          <label>Quantity (L) <input className="input" type="number" inputMode="decimal" min="0.01" step="0.01" value={payload.quantity} onChange={setMilkField('quantity')} required /></label>
          <label>Notes <textarea className="input" value={payload.notes || ''} onChange={setMilkField('notes')} /></label>
        </>
      ) : (
        <>
          <label>Date <input className="input" type="date" value={payload.record.record_date} onChange={setTreatmentField('record_date')} required /></label>
          <label>Disease or condition <input className="input" value={payload.record.disease_type} onChange={setTreatmentField('disease_type')} required /></label>
          <label>Category <input className="input" value={payload.record.disease_category || ''} onChange={setTreatmentField('disease_category')} /></label>
          <label>Severity
            <select className="input" value={payload.record.severity || ''} onChange={setTreatmentField('severity')}>
              <option value="">Not specified</option><option value="mild">Mild</option><option value="moderate">Moderate</option><option value="severe">Severe</option>
            </select>
          </label>
          <label>Symptoms <textarea className="input" value={payload.record.symptoms || ''} onChange={setTreatmentField('symptoms')} /></label>
          <label>Medicine <input className="input" value={payload.record.medicine || ''} onChange={setTreatmentField('medicine')} /></label>
          <label>Dosage <input className="input" value={payload.record.dosage || ''} onChange={setTreatmentField('dosage')} /></label>
          <label>Route <input className="input" value={payload.record.route || ''} onChange={setTreatmentField('route')} /></label>
          <label>Follow-up date <input className="input" type="date" value={payload.record.follow_up_date || ''} onChange={setTreatmentField('follow_up_date')} /></label>
          <label>Milk withdrawal until <input className="input" type="date" value={payload.record.withdrawal_until || ''} onChange={setTreatmentField('withdrawal_until')} /></label>
          <label>Notes <textarea className="input" value={payload.record.notes || ''} onChange={setTreatmentField('notes')} /></label>
        </>
      )}
      <div className="outbox-correction-actions">
        <button type="submit">Save changes</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default function OutboxStatus() {
  const { farm, user } = useAuth();
  const { notifyChange } = useData();
  const [entries, setEntries] = useState([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [showAttention, setShowAttention] = useState(false);
  const [fixingId, setFixingId] = useState(null);
  const [cows, setCows] = useState([]);

  const refresh = useCallback(async () => {
    try {
      setEntries(await listOutboxEntries());
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    }
  }, []);

  const sync = useCallback(async () => {
    if (!online || !user?.id || !farm?.id) return;
    setSyncing(true);
    try {
      await syncOutbox({ userId: user.id, farmId: farm.id });
      await refresh();
      notifyChange();
    } catch (syncError) {
      setError(syncError.message);
    } finally {
      setSyncing(false);
    }
  }, [online, user?.id, farm?.id, refresh, notifyChange]);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    const onChanged = () => {
      refresh();
      requestOutboxBackgroundSync().catch((syncError) => setError(syncError.message));
      if (navigator.onLine) sync();
    };
    const onMessage = (event) => {
      if (event.data?.type === 'SYNC_OUTBOX') sync();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') sync();
    };

    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    window.addEventListener('dairyfarm:outbox-changed', onChanged);
    document.addEventListener('visibilitychange', onVisibility);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    refresh();
    sync();
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
      window.removeEventListener('dairyfarm:outbox-changed', onChanged);
      document.removeEventListener('visibilitychange', onVisibility);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, [refresh, sync]);

  useEffect(() => {
    if (online) sync();
  }, [online, sync]);

  const scopedEntries = entries.filter((entry) => entry.farm_id === farm?.id && entry.user_id === user?.id);
  const attention = scopedEntries.filter((entry) => entry.status === 'needs_attention');
  const otherAccountEntries = entries.filter((entry) => entry.user_id !== user?.id || entry.farm_id !== farm?.id);
  const pendingCount = scopedEntries.filter((entry) => entry.status !== 'needs_attention').length;
  const attentionCount = attention.length + otherAccountEntries.length;
  const status = error ? 'Sync status unavailable'
    : !online ? 'Offline'
      : syncing ? `Syncing ${pendingCount}`
        : attentionCount ? `Needs attention ${attentionCount}`
          : pendingCount ? `Not synced ${pendingCount}` : 'All saved';

  const discard = async (entry) => {
    if (!window.confirm('Discard this unsynced record? This cannot be undone.')) return;
    try {
      await removeOutboxEntry(entry.uuid);
      await refresh();
    } catch (discardError) {
      setError(discardError.message);
    }
  };

  const retry = async (entry) => {
    try {
      await updateOutboxEntry({ ...entry, status: 'pending', error: null });
      await refresh();
      sync();
    } catch (retryError) {
      setError(retryError.message);
    }
  };

  const saveCorrection = async (entry, payload) => {
    try {
      const safe = createOutboxEntry({
        uuid: entry.uuid,
        kind: entry.kind,
        farm_id: entry.farm_id,
        user_id: entry.user_id,
        timestamp: entry.timestamp,
        payload,
      });
      await updateOutboxEntry({ ...entry, payload: safe.payload, status: 'pending', error: null });
      setFixingId(null);
      await refresh();
      sync();
    } catch (saveError) {
      setError(saveError.message);
    }
  };

  useEffect(() => {
    if (!farm?.id) return;
    listCows(farm.id).then(setCows)
      .catch((loadError) => {
        if (navigator.onLine) setError(loadError.message);
      });
  }, [farm?.id]);

  return (
    <div className={`outbox-status ${!online ? 'is-offline' : attention.length ? 'has-attention' : ''}`}>
      <span className="outbox-indicator" aria-hidden="true" />
      <span role="status" aria-live="polite">{status}</span>
      {attentionCount > 0 && (
        <button type="button" className="outbox-review" onClick={() => setShowAttention((value) => !value)}>
          {showAttention ? 'Hide' : 'Review'}
        </button>
      )}
      {showAttention && attentionCount > 0 && (
        <div className="outbox-attention-panel">
          <strong>Needs attention</strong>
          {otherAccountEntries.map((entry) => (
            <div className="outbox-attention-item" key={entry.uuid}>
              <span>This record belongs to a different account.</span>
              <div><button type="button" onClick={() => discard(entry)}>Discard</button></div>
            </div>
          ))}
          {attention.map((entry) => (
            <div className="outbox-attention-item" key={entry.uuid}>
              <span>{entry.kind === 'milk_record' ? 'Milk record' : 'Treatment'}: {entry.error}</span>
              <div>
                <button type="button" onClick={() => setFixingId(entry.uuid)}>Fix</button>
                <button type="button" onClick={() => retry(entry)}>Retry</button>
                <button type="button" onClick={() => discard(entry)}>Discard</button>
              </div>
              {fixingId === entry.uuid && (
                <OutboxCorrection
                  entry={entry}
                  cows={cows}
                  onCancel={() => setFixingId(null)}
                  onSave={(payload) => saveCorrection(entry, payload)}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
