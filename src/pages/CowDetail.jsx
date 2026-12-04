import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Droplets, Milk, Pencil, PawPrint, Sun, CalendarDays, CalendarRange, Clock3, Users, HeartPulse, Plus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { fetchAllRecords } from '../services/milkService';
import { getCow, listAnimalEvents, listCows } from '../services/cowService';
import { endOfWeek, formatDate, startOfMonth, startOfWeek, todayStr, addDays } from '../utils/dates';
import { sum, dailyTotals } from '../utils/aggregate';
import { litres, num } from '../utils/format';
import { Alert, EmptyState, Pagination, Spinner, StatCard } from '../components/ui';
import { Modal } from '../components/Modal';
import CowForm from '../components/CowForm';
import { TrendChart } from '../components/charts';
import { listHealthRecords } from '../services/healthService';
import TreatmentSheet from '../components/TreatmentSheet';

const PAGE = 15;

export default function CowDetail() {
  const { id } = useParams();
  const { farm, role } = useAuth();
  const { version, notifyChange } = useData();
  const toast = useToast();
  const [cow, setCow] = useState(null);
  const [records, setRecords] = useState([]);
  const [events, setEvents] = useState([]);
  const [healthRecords, setHealthRecords] = useState([]);
  const [herd, setHerd] = useState([]);
  const [tab, setTab] = useState(role === 'vet' ? 'health' : 'overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [treatmentSheet, setTreatmentSheet] = useState(null);
  const [page, setPage] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const today = todayStr();

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const c = await getCow(id);
        if (!c || c.farm_id !== farm.id) { if (alive) { setCow(null); setLoading(false); } return; }
        const [recs, eventPage, animals, treatments] = await Promise.all([
          role === 'vet' ? Promise.resolve([]) : fetchAllRecords(farm.id, { cowId: id }),
          online ? listAnimalEvents(farm.id, { animalId: id, pageSize: 100 }) : Promise.resolve({ rows: [] }),
          listCows(farm.id),
          listHealthRecords(farm.id, { animalId: id, includeCosts: role === 'owner' || role === 'manager' }),
        ]);
        if (alive) { setCow(c); setRecords(recs); setEvents(eventPage.rows); setHerd(animals); setHealthRecords(treatments); setError(''); setLoading(false); }
      } catch (e) { if (alive) { setError(e.message); setLoading(false); } }
    })();
    return () => { alive = false; };
  }, [id, farm.id, version, role, online]);

  const calc = useMemo(() => {
    const wk = [startOfWeek(today), endOfWeek(today)];
    // History grouped by day, newest first
    const byDay = new Map();
    records.forEach((r) => {
      const d = byDay.get(r.record_date) || { date: r.record_date, MORNING: null, LUNCH: null, EVENING: null, total: 0 };
      d[r.session] = r.quantity; d.total += r.quantity;
      byDay.set(r.record_date, d);
    });
    return {
      total: sum(records),
      today: sum(records.filter((r) => r.record_date === today)),
      week: sum(records.filter((r) => r.record_date >= wk[0] && r.record_date <= wk[1])),
      month: sum(records.filter((r) => r.record_date >= startOfMonth(today))),
      history: [...byDay.values()].sort((a, b) => (a.date < b.date ? 1 : -1)),
      trend: dailyTotals(records, addDays(today, -29), today),
    };
  }, [records, today]);

  if (loading) return <Spinner label="Loading cow…" />;
  if (error) return <Alert>{error}</Alert>;
  if (!cow) return <EmptyState icon={PawPrint} title="Cow not found" action={<Link className="btn" to="/cows">Back to cows</Link>}>This cow does not exist on your farm.</EmptyState>;

  const slice = calc.history.slice(page * PAGE, page * PAGE + PAGE);
  const cell = (v) => (v == null ? <span className="muted">—</span> : num(v));
  const animalStatus = cow.lifecycle_status !== 'active'
    ? cow.lifecycle_status
    : cow.status === 'ACTIVE' ? 'Active' : 'Inactive';
  const family = new Map(herd.map((animal) => [animal.id, animal]));
  const offspring = herd.filter((animal) => animal.dam_id === cow.id || animal.sire_id === cow.id);
  const timeline = [
    ...events.map((event) => ({ id: event.id, date: event.event_date, label: event.event_type.replace('_', ' '), detail: event.cause || event.counterparty || event.notes || '' })),
    ...(role === 'vet' ? [] : records.map((record) => ({ id: record.id, date: record.record_date, label: `${record.session.toLowerCase()} milk`, detail: `${num(record.quantity)} L` }))),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const activeWithdrawal = healthRecords.find((record) => record.withdrawal_until >= today);
  const canSeeCosts = (role === 'owner' || role === 'manager') && online;

  return (
    <>
      <p style={{ marginBottom: 14 }}><Link to="/cows" className="btn btn-outline btn-sm"><ArrowLeft size={16} /> All cows</Link></p>
      <div className="card" style={{ marginBottom: 18 }}>
        <div className="cow-hero">
          {cow.photo_url ? <img src={cow.photo_url} alt={cow.name} /> : <div className="ph"><PawPrint size={40} /></div>}
          <div style={{ flex: 1, minWidth: 220 }}>
            <h1>{cow.name} <span className={`badge ${animalStatus === 'Active' ? '' : 'badge-muted'}`} style={{ verticalAlign: 'middle' }}>{animalStatus}</span></h1>
            <p className="muted">Ear tag {cow.ear_tag}</p>
            <div className="kv" style={{ marginTop: 14 }}>
              <div><span>Breed</span><b>{cow.breed || '—'}</b></div>
              <div><span>Date of birth</span><b>{cow.date_of_birth ? formatDate(cow.date_of_birth) : '—'}</b></div>
              <div><span>Weight</span><b>{cow.weight ? `${num(cow.weight)} kg` : '—'}</b></div>
            </div>
            {cow.notes && <p style={{ marginTop: 12 }}><span className="muted">Notes: </span>{cow.notes}</p>}
          </div>
          <div className="header-actions">
            {role !== 'vet' && cow.status === 'ACTIVE' && cow.lifecycle_status === 'active' && <Link className="btn" to="/record-milk" state={{ cowId: cow.id }}><Droplets size={18} /> Record milk</Link>}
            {role !== 'vet' && <button className="btn btn-outline" onClick={() => setEditing(true)}><Pencil size={18} /> Edit</button>}
          </div>
        </div>
      </div>

      {activeWithdrawal && <div className="alert alert-warn health-withdrawal-banner">
        <HeartPulse size={18} /><div><b>Milk withdrawal active</b><span>Do not use milk from this animal until {formatDate(activeWithdrawal.withdrawal_until)}.</span></div>
      </div>}

      <div className="tabs" role="tablist" aria-label="Animal profile sections">
        {[
          ...(role === 'vet' ? [] : [['overview', 'Overview'], ['milk', 'Milk']]),
          ['health', 'Health'], ['family', 'Family'], ['timeline', 'Timeline'],
        ].map(([value, label]) => (
          <button key={value} type="button" className={`tab ${tab === value ? 'active' : ''}`} role="tab"
            aria-selected={tab === value} onClick={() => { setTab(value); setPage(0); }}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && <div className="stat-grid">
        <StatCard primary icon={Milk} label="Total milk produced" value={num(calc.total)} unit="L" />
        <StatCard icon={Sun} label="Today" value={num(calc.today)} unit="L" />
        <StatCard icon={CalendarRange} label="This week" value={num(calc.week)} unit="L" />
        <StatCard icon={CalendarDays} label="This month" value={num(calc.month)} unit="L" />
      </div>}

      {(tab === 'overview' || tab === 'milk') && <section className="card" style={{ marginBottom: 18 }}>
        <div className="card-head"><h2>Last 30 days</h2></div>
        <TrendChart data={calc.trend} height={260} />
      </section>}

      {(tab === 'overview' || tab === 'milk') && <section className="card">
        <div className="card-head"><h2>Production history</h2><span className="muted small">{records.length} records</span></div>
        {calc.history.length === 0 ? (
          <EmptyState icon={Droplets} title={`No milk recorded for ${cow.name} yet`}>Records will appear here once you save them.</EmptyState>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th className="num">Morning</th><th className="num">Lunch</th><th className="num">Evening</th><th className="num">Total (L)</th></tr></thead>
                <tbody>
                  {slice.map((d) => (
                    <tr key={d.date}>
                      <td className="nowrap">{formatDate(d.date)}</td>
                      <td className="num">{cell(d.MORNING)}</td><td className="num">{cell(d.LUNCH)}</td><td className="num">{cell(d.EVENING)}</td>
                      <td className="num"><b>{num(d.total)}</b></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={PAGE} total={calc.history.length} onPage={setPage} />
          </>
        )}
      </section>}

      {tab === 'family' && <section className="card">
        <div className="card-head"><h2>Family</h2><Users size={18} /></div>
        <div className="family-grid">
          <div><span className="muted">Dam</span><p>{cow.dam_id && family.has(cow.dam_id) ? <Link to={`/cows/${cow.dam_id}`}>{family.get(cow.dam_id).name} ({family.get(cow.dam_id).ear_tag})</Link> : 'Not recorded'}</p></div>
          <div><span className="muted">Sire</span><p>{cow.sire_id && family.has(cow.sire_id) ? <Link to={`/cows/${cow.sire_id}`}>{family.get(cow.sire_id).name} ({family.get(cow.sire_id).ear_tag})</Link> : cow.sire_name || 'Not recorded'}</p></div>
        </div>
        <h3 style={{ marginTop: 20 }}>Offspring</h3>
        {offspring.length === 0 ? <p className="muted" style={{ marginTop: 8 }}>No offspring linked yet.</p> : (
          <ul className="family-list">{offspring.map((animal) => <li key={animal.id}><Link to={`/cows/${animal.id}`}>{animal.name} ({animal.ear_tag})</Link><span className="muted">{animal.category}</span></li>)}</ul>
        )}
      </section>}

      {tab === 'health' && <section className="card health-panel">
        <div className="card-head">
          <div><h2>Health history</h2><p className="muted small">{healthRecords.length} treatment records</p></div>
          <button type="button" className="btn" onClick={() => setTreatmentSheet({ animal: cow })}><Plus size={18} /> Log treatment</button>
        </div>
        {healthRecords.length === 0 ? <p className="muted">No health records for {cow.name} yet.</p> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Date</th><th>Condition</th><th>Veterinarian</th><th>Follow-up / withdrawal</th>{canSeeCosts && <th className="num">Total cost</th>}<th /></tr></thead>
            <tbody>{healthRecords.map((record) => <tr key={record.id}>
              <td>{formatDate(record.record_date)}</td><td>{record.disease_type}<small className="health-secondary">{record.symptoms || record.disease_category || ''}</small></td>
              <td>{record.veterinarians?.name || '—'}</td>
              <td>{record.follow_up_date ? `Follow-up ${formatDate(record.follow_up_date)}` : '—'}
                {record.withdrawal_until && <small className={record.withdrawal_until >= today ? 'health-withdrawal' : 'health-secondary'}>Withdrawal until {formatDate(record.withdrawal_until)}</small>}</td>
              {canSeeCosts && <td className="num">{Number(record.total_cost || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>}
              <td>{record.pendingSync ? <span className="offline-tag">Not synced</span>
                : <button className="btn btn-outline btn-sm" onClick={() => setTreatmentSheet({ animal: cow, editRecord: record })}>Edit</button>}</td>
            </tr>)}</tbody>
          </table></div>
        )}
      </section>}

      {tab === 'timeline' && <section className="card">
        <div className="card-head"><h2>Timeline</h2><Clock3 size={18} /></div>
        {timeline.length === 0 ? <p className="muted">No events recorded for this animal yet.</p> : (
          <ol className="animal-timeline">{timeline.map((item) => <li key={`${item.label}-${item.id}`}>
            <time dateTime={item.date}>{formatDate(item.date)}</time><b>{item.label}</b>{item.detail && <span>{item.detail}</span>}
          </li>)}</ol>
        )}
      </section>}

      {editing && (
        <Modal title={`Edit ${cow.name}`} onClose={() => setEditing(false)}>
          <CowForm cow={cow} onCancel={() => setEditing(false)}
            onSaved={(c) => { setEditing(false); setCow(c); toast.success(`${c.name} was updated.`); notifyChange(); }} />
        </Modal>
      )}
      {treatmentSheet && <TreatmentSheet animal={treatmentSheet.animal} editRecord={treatmentSheet.editRecord}
        onClose={() => setTreatmentSheet(null)} onSaved={(saved) => {
          setTreatmentSheet(null);
          const pending = Array.isArray(saved) && saved.some((record) => record.pendingSync);
          toast.success(pending
            ? 'Treatment saved on this phone. It will sync when online; costs were not stored offline.'
            : 'Treatment record saved.');
          notifyChange();
        }} />}
    </>
  );
}
