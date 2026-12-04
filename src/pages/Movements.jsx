import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { listAnimalEventDates, listAnimalEvents, listCows, undoAnimalEvent } from '../services/cowService';
import { formatDate } from '../utils/dates';
import { Alert, EmptyState, PageHeader, Pagination, Spinner } from '../components/ui';
import { ConfirmDialog, Modal } from '../components/Modal';
import AnimalEventForm from '../components/AnimalEventForm';

const PAGE_SIZE = 15;
const labels = { birth: 'Birth', purchase: 'Purchase', sale: 'Sale', death: 'Death', culled: 'Culled', transfer_out: 'Transfer out' };

function sixMonthStart() {
  const date = new Date();
  date.setDate(1);
  date.setMonth(date.getMonth() - 5);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`;
}

export default function Movements() {
  const { farm } = useAuth();
  const { version, notifyChange } = useData();
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [count, setCount] = useState(0);
  const [animals, setAnimals] = useState([]);
  const [eventDates, setEventDates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [eventType, setEventType] = useState('ALL');
  const [adding, setAdding] = useState(false);
  const [undoing, setUndoing] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [eventPage, allAnimals, recentDates] = await Promise.all([
        listAnimalEvents(farm.id, { page, pageSize: PAGE_SIZE, eventType: eventType === 'ALL' ? undefined : eventType }),
        listCows(farm.id),
        listAnimalEventDates(farm.id, sixMonthStart()),
      ]);
      setRows(eventPage.rows);
      setCount(eventPage.count);
      setAnimals(allAnimals);
      setEventDates(recentDates);
      setError('');
    } catch (requestError) { setError(requestError.message); }
    finally { setLoading(false); }
  }, [farm.id, page, eventType]);

  useEffect(() => { load(); }, [load, version]);

  const monthCounts = useMemo(() => {
    const counts = new Map();
    eventDates.forEach((event) => {
      const key = event.event_date.slice(0, 7);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const start = new Date(`${sixMonthStart()}T00:00:00`);
    return Array.from({ length: 6 }, (_, index) => {
      const date = new Date(start.getFullYear(), start.getMonth() + index, 1);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      return { key, label: date.toLocaleString(undefined, { month: 'short' }), count: counts.get(key) || 0 };
    });
  }, [eventDates]);
  const maxMonthCount = Math.max(1, ...monthCounts.map((month) => month.count));

  const undo = async () => {
    setBusy(true);
    try {
      await undoAnimalEvent(undoing.id);
      toast.success('Event undone. The animal status has been restored.');
      setUndoing(null);
      notifyChange();
    } catch (requestError) { toast.error(requestError.message); }
    finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Herd movements" subtitle="Births, purchases, sales and exits from the herd.">
        <Link className="btn btn-outline" to="/cows">Back to herd</Link>
        <button className="btn" onClick={() => setAdding(true)}><Plus size={18} /> Record movement</button>
      </PageHeader>
      {error && <Alert>{error}</Alert>}
      <section className="card">
        <div className="card-head"><h2>Movements by month</h2><span className="muted small">Last six months</span></div>
        <div className="movement-chart" aria-label="Animal movements in the last six months">
          {monthCounts.map((month) => <div key={month.key} className="movement-chart-row">
            <span>{month.label}</span><div className="movement-chart-track"><i style={{ width: `${(month.count / maxMonthCount) * 100}%` }} /></div>
            <b>{month.count}</b>
          </div>)}
        </div>
        <div className="filters" style={{ marginBottom: 16 }}>
          <div className="field">
            <label htmlFor="event-filter">Event type</label>
            <select id="event-filter" className="input" value={eventType} onChange={(event) => { setEventType(event.target.value); setPage(0); }}>
              <option value="ALL">All movements</option>
              {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </div>
        {loading ? <Spinner label="Loading herd movements…" /> : rows.length === 0 ? (
          <EmptyState icon={ArrowLeftRight} title="No herd movements recorded">
            Record a birth, purchase, sale or other change to the herd.
          </EmptyState>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Animal</th><th>Movement</th><th>Details</th><th className="num">Amount</th><th /></tr></thead>
                <tbody>
                  {rows.map((event) => (
                    <tr key={event.id}>
                      <td className="nowrap">{formatDate(event.event_date)}</td>
                      <td><Link to={`/cows/${event.animal_id}`}>{event.cows?.name || 'Animal'}</Link><span className="muted"> · {event.cows?.ear_tag}</span></td>
                      <td>{labels[event.event_type]}</td>
                      <td>{event.counterparty || event.cause || event.notes || '—'}</td>
                      <td className="num">{event.amount == null ? '—' : `KES ${Number(event.amount).toLocaleString()}`}</td>
                      <td className="actions">
                        {new Date(event.created_at).getTime() >= Date.now() - 24 * 60 * 60 * 1000 && (
                          <button className="btn btn-outline btn-sm" onClick={() => setUndoing(event)}>Undo</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={PAGE_SIZE} total={count} onPage={setPage} />
          </>
        )}
      </section>
      {adding && <Modal title="Record a herd movement" onClose={() => setAdding(false)}>
        <AnimalEventForm animals={animals} onCancel={() => setAdding(false)} onSaved={(message) => {
          setAdding(false); toast.success(message); notifyChange();
        }} />
      </Modal>}
      {undoing && <ConfirmDialog title={`Undo ${labels[undoing.event_type].toLowerCase()}?`}
        message={['sale', 'death', 'culled', 'transfer_out'].includes(undoing.event_type)
          ? "This restores the animal's previous herd status. The event will remain in the history as undone."
          : 'This removes the event from the movement list. The animal record will not change.'}
        confirmLabel="Undo event" busy={busy} onConfirm={undo} onCancel={() => setUndoing(null)} />}
    </>
  );
}
