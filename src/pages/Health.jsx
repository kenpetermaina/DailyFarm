import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { addVeterinarian, deleteTreatment, listHealthExpenseTotals, listHealthRecords, listVeterinarians } from '../services/healthService';
import { listCows } from '../services/cowService';
import { Alert, Field, PageHeader, Spinner } from '../components/ui';
import TreatmentSheet from '../components/TreatmentSheet';
import { addDays, formatDate, startOfMonth, todayStr } from '../utils/dates';

const formatHealthDate = (date) => formatDate(date).replace(/^0/, '');

function HealthEmpty({ sentence, action, onAction }) {
  return <div className="health-empty">
    <span>{sentence}</span>
    {action && <button type="button" className="health-text-link" onClick={onAction}>{action}</button>}
  </div>;
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function downloadCsv(filename, rows) {
  const contents = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([`\uFEFF${contents}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Health() {
  const { farm, role } = useAuth();
  const { version, notifyChange } = useData();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const canSeeCosts = role === 'owner' || role === 'manager';
  const [online, setOnline] = useState(navigator.onLine);
  const showCosts = canSeeCosts && online;
  const currency = farm?.currency || 'KES';
  const [records, setRecords] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [vets, setVets] = useState([]);
  const [animals, setAnimals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [sheet, setSheet] = useState(null);
  const [from, setFrom] = useState(`${todayStr().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayStr());
  const [vetForm, setVetForm] = useState({ name: '', phone: '', clinic: '' });
  const [savingVet, setSavingVet] = useState(false);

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
    if (params.get('new') === '1') {
      setSheet({});
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      listHealthRecords(farm.id, { includeCosts: canSeeCosts }),
      listVeterinarians(farm.id).catch((e) => {
        if (!navigator.onLine) return [];
        throw e;
      }),
      listCows(farm.id),
      showCosts ? listHealthExpenseTotals(farm.id) : Promise.resolve([]),
    ]).then(([health, veterinarians, herd, costRows]) => {
      if (!active) return;
      setRecords(health); setVets(veterinarians); setAnimals(herd); setExpenses(costRows);
      setError('');
    }).catch((e) => active && setError(`Could not load veterinary records: ${e.message}`))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [farm.id, version, canSeeCosts, showCosts]);

  const filtered = records.filter((row) => row.record_date >= from && row.record_date <= to);
  const expensesInRange = expenses.filter((row) => row.expense_date >= from && row.expense_date <= to);
  const dateRangeLabel = `${formatHealthDate(from)} to ${formatHealthDate(to)}`;
  const quickRange = from === `${todayStr().slice(0, 4)}-01-01` && to === todayStr() ? 'year'
    : from === addDays(todayStr(), -29) && to === todayStr() ? 'last30'
      : from === startOfMonth(todayStr()) && to === todayStr() ? 'month' : '';
  const costTotal = expensesInRange.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const costBreakdown = useMemo(() => {
    const recordsById = new Map(records.map((row) => [row.id, row]));
    const byVet = new Map();
    const byDisease = new Map();
    expensesInRange.forEach((expense) => {
      const record = recordsById.get(expense.source_id);
      const vet = record?.veterinarians?.name || 'Farm staff / self-treated';
      const disease = record?.disease_type || 'Unspecified';
      byVet.set(vet, (byVet.get(vet) || 0) + Number(expense.amount || 0));
      byDisease.set(disease, (byDisease.get(disease) || 0) + Number(expense.amount || 0));
    });
    const ordered = (groups) => [...groups.entries()].map(([label, amount]) => ({ label, amount }))
      .sort((a, b) => b.amount - a.amount);
    return { vets: ordered(byVet), diseases: ordered(byDisease) };
  }, [expensesInRange, records]);
  const currentWithdrawal = new Set(records.filter((row) => row.withdrawal_until >= todayStr())
    .map((row) => row.animal_id)).size;
  const dueFollowUps = records.filter((row) => row.follow_up_date && row.follow_up_date >= todayStr());
  const diseases = useMemo(() => {
    const groups = new Map();
    filtered.forEach((row) => {
      const label = row.disease_type || 'Unspecified';
      const entry = groups.get(label) || { label, cases: 0, animals: new Set(), totalCost: 0 };
      entry.cases += 1;
      entry.animals.add(row.animal_id);
      groups.set(label, entry);
    });
    if (canSeeCosts) {
      const recordsById = new Map(filtered.map((row) => [row.id, row]));
      expensesInRange.forEach((expense) => {
        const record = recordsById.get(expense.source_id);
        const disease = groups.get(record?.disease_type || 'Unspecified');
        if (disease) disease.totalCost += Number(expense.amount || 0);
      });
    }
    return [...groups.values()].map((item) => ({ ...item, animals: item.animals.size }))
      .sort((a, b) => b.cases - a.cases);
  }, [filtered, expensesInRange, canSeeCosts]);
  const totalDiseaseCases = diseases.reduce((total, disease) => total + disease.cases, 0);

  const onSaved = (saved) => {
    const pending = Array.isArray(saved) && saved.some((record) => record.pendingSync);
    setSheet(null);
    notifyChange();
    toast.success(pending
      ? 'Treatment saved on this phone. It will sync when online; costs were not stored offline.'
      : 'Treatment record saved.');
  };
  const onDelete = async (row) => {
    const animal = row.cows?.name || 'this animal';
    if (!window.confirm(`Delete the treatment record for ${animal} on ${formatHealthDate(row.record_date)}? Its linked expense will be soft-deleted.`)) return;
    try {
      await deleteTreatment(row.id, farm.id);
      notifyChange(); toast.success('Treatment record deleted.');
    } catch (e) { toast.error(`Could not delete the treatment: ${e.message}`); }
  };
  const saveVet = async (event) => {
    event.preventDefault();
    setSavingVet(true);
    try {
      await addVeterinarian(farm.id, vetForm);
      setVetForm({ name: '', phone: '', clinic: '' });
      notifyChange(); toast.success('Veterinarian added.');
    } catch (e) { toast.error(`Could not add veterinarian: ${e.message}`); }
    finally { setSavingVet(false); }
  };
  const exportDiseaseReport = () => downloadCsv('dairyfarm-disease-report.csv', [
    ['Date range', dateRangeLabel],
    ['Disease', 'Cases', 'Animals', ...(showCosts ? [`Total cost (${currency})`] : [])],
    ...diseases.map((row) => [row.label, row.cases, row.animals, ...(showCosts ? [row.totalCost.toFixed(2)] : [])]),
  ]);
  const exportHealthReport = () => downloadCsv('dairyfarm-veterinary-report.csv', [
    ['Date range', dateRangeLabel],
    ['Date', 'Animal', 'Ear tag', 'Condition', 'Category', 'Severity', 'Veterinarian', 'Follow-up', 'Withdrawal until',
      ...(showCosts ? ['Visit fee', 'Medicine cost', 'Total cost', 'Payment status'] : [])],
    ...filtered.map((row) => [
      formatHealthDate(row.record_date), row.cows?.name, row.cows?.ear_tag, row.disease_type, row.disease_category, row.severity,
      row.veterinarians?.name, formatHealthDate(row.follow_up_date), formatHealthDate(row.withdrawal_until),
      ...(showCosts ? [row.visit_fee, row.medicine_cost, row.total_cost, row.payment_status] : []),
    ]),
  ]);

  if (loading) return <Spinner label="Loading veterinary records…" />;

  return (
    <div className="health-page">
      <PageHeader title="Health & Vet" subtitle="Treatment records, withdrawal periods, veterinarians and disease trends.">
        <button className="btn" onClick={() => setSheet({})}><Plus size={18} /> Log treatment</button>
      </PageHeader>
      {error && <Alert>{error}</Alert>}
      <div className="tabs health-tabs" role="tablist" aria-label="Health sections">
        {[['overview', 'Overview'], ['vets', 'Veterinarians'], ['diseases', 'Disease reporting']].map(([key, label]) => (
          <button key={key} type="button" className={`tab ${tab === key ? 'active' : ''}`} role="tab"
            aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && <>
        <div className="health-stats">
          <div className="health-stat"><span>Treatments in range</span><strong>{filtered.length}</strong></div>
          <div className="health-stat"><span>Withdrawal active</span><strong>{currentWithdrawal}</strong></div>
          <div className="health-stat"><span>Follow-ups upcoming</span><strong>{dueFollowUps.length}</strong></div>
          <div className="health-stat"><span>Vet costs in range</span><strong>{showCosts ? <><small>{currency}</small> {costTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</> : '—'}</strong></div>
        </div>
        <section className="card health-panel">
          <div className="card-head health-filter-head">
            <div><h2>Treatment history</h2><p className="muted small">{filtered.length} records</p></div>
            <div className="health-export-actions">
              <button type="button" className="btn btn-outline btn-sm" onClick={exportHealthReport}><Download size={16} /> Export CSV</button>
            </div>
          </div>
          <div className="health-date-toolbar">
            <div className="health-date-filters">
            <Field label="From" htmlFor="health-from"><input id="health-from" className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To" htmlFor="health-to"><input id="health-to" className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </div>
            <div className="health-range-actions" aria-label="Quick date ranges">
              <button type="button" className={quickRange === 'year' ? 'is-selected' : ''} onClick={() => { setFrom(`${todayStr().slice(0, 4)}-01-01`); setTo(todayStr()); }}>This year</button>
              <button type="button" className={quickRange === 'last30' ? 'is-selected' : ''} onClick={() => { setFrom(addDays(todayStr(), -29)); setTo(todayStr()); }}>Last 30 days</button>
              <button type="button" className={quickRange === 'month' ? 'is-selected' : ''} onClick={() => { setFrom(startOfMonth(todayStr())); setTo(todayStr()); }}>This month</button>
            </div>
          </div>
          <p className="health-date-range-label">{dateRangeLabel}</p>
          {filtered.length === 0 ? <HealthEmpty sentence={`No treatments recorded between ${formatHealthDate(from)} and ${formatHealthDate(to)}.`} action="Log treatment" onAction={() => setSheet({})} /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Date</th><th>Animal</th><th>Condition</th><th>Veterinarian</th><th>Follow-up / withdrawal</th>{canSeeCosts && <th className="num">Total cost</th>}<th /></tr></thead>
                <tbody>{filtered.map((row) => <tr key={row.id}>
                  <td className="nowrap">{formatHealthDate(row.record_date)}</td>
                  <td>{row.cows?.name || animals.find((item) => item.id === row.animal_id)?.name || 'Animal'} <span className="muted">({row.cows?.ear_tag || animals.find((item) => item.id === row.animal_id)?.ear_tag || '—'})</span></td>
                  <td>{row.disease_type}{row.pendingSync && <span className="offline-tag">Not synced</span>}<small className="health-secondary">{row.disease_category || row.severity || ''}</small></td>
                  <td>{row.veterinarians?.name || '—'}</td>
                  <td>{row.follow_up_date && <>Follow-up {formatHealthDate(row.follow_up_date)}</>}
                    {row.follow_up_date && row.withdrawal_until && <br />}
                    {row.withdrawal_until && <span className={row.withdrawal_until >= todayStr() ? 'health-withdrawal' : ''}>Withdrawal until {formatHealthDate(row.withdrawal_until)}</span>}
                    {!row.follow_up_date && !row.withdrawal_until && '—'}
                  </td>
                  {showCosts && <td className="num">{Number(row.total_cost || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>}
                  <td className="health-row-actions">
                    {!row.pendingSync && <button className="btn btn-outline btn-sm" onClick={() => setSheet({ editRecord: row, animal: animals.find((item) => item.id === row.animal_id) })}>Edit</button>}
                    {!row.pendingSync && <button className="icon-btn" aria-label={`Delete treatment for ${row.cows?.name || 'animal'}`} onClick={() => onDelete(row)}><Trash2 size={16} /></button>}
                  </td>
                </tr>)}</tbody>
              </table>
            </div>
          )}
        </section>
        {showCosts && <section className="card health-panel">
          <div className="card-head"><div><h2>Veterinary cost report</h2><p className="muted small">Linked veterinary expenses only.</p></div>
            <button className="btn btn-outline btn-sm" onClick={() => downloadCsv('dairyfarm-veterinary-costs.csv', [
              ['Date range', dateRangeLabel],
              ['Date', 'Animal', 'Ear tag', 'Condition', `Amount (${currency})`],
              ...expensesInRange.map((item) => {
                const record = records.find((row) => row.id === item.source_id);
                return [formatHealthDate(item.expense_date), record?.cows?.name || item.animal_id, record?.cows?.ear_tag, record?.disease_type, item.amount];
              }),
              ['Total', costTotal],
            ])}><Download size={16} /> Export costs</button>
          </div>
          <p className="health-cost-total"><small>{currency}</small> {costTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
          {costTotal === 0 ? <p className="muted small health-cost-empty">No veterinary costs recorded between {formatHealthDate(from)} and {formatHealthDate(to)}.</p> : (
            <div className="health-cost-breakdowns">
              {[['By veterinarian', costBreakdown.vets], ['By disease', costBreakdown.diseases]].map(([heading, rows]) => (
                <div key={heading}>
                  <h3>{heading}</h3>
                  <table className="table"><tbody>{rows.map((row) => <tr key={row.label}>
                    <td>{row.label}</td><td className="num"><small>{currency}</small> {row.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                  </tr>)}</tbody></table>
                </div>
              ))}
            </div>
          )}
        </section>}
      </>}

      {tab === 'vets' && <div className="grid grid-main health-vet-layout">
        <section className="card health-panel">
          <div className="card-head"><h2>Veterinarians</h2><span className="muted small">{vets.length} active</span></div>
          {vets.length === 0 ? <HealthEmpty sentence={`No veterinarians listed between ${formatHealthDate(from)} and ${formatHealthDate(to)}.`} /> : (
            <ul className="health-vet-list">{vets.map((item) => <li key={item.id}>
              <b>{item.name}</b><span>{[item.clinic, item.phone].filter(Boolean).join(' · ') || 'Contact details not recorded'}</span>
            </li>)}</ul>
          )}
        </section>
        <section className="card health-panel">
          <div className="card-head"><h2>Add veterinarian</h2></div>
          <form onSubmit={saveVet}>
            <Field label="Name" htmlFor="vet-name" required><input id="vet-name" className="input" value={vetForm.name} onChange={(e) => setVetForm({ ...vetForm, name: e.target.value })} required /></Field>
            <Field label="Phone" htmlFor="vet-phone"><input id="vet-phone" className="input" type="tel" inputMode="tel" value={vetForm.phone} onChange={(e) => setVetForm({ ...vetForm, phone: e.target.value })} /></Field>
            <Field label="Clinic" htmlFor="vet-clinic"><input id="vet-clinic" className="input" value={vetForm.clinic} onChange={(e) => setVetForm({ ...vetForm, clinic: e.target.value })} /></Field>
            <button className="btn btn-outline" type="submit" disabled={savingVet}>{savingVet ? 'Saving…' : 'Add veterinarian'}</button>
          </form>
        </section>
      </div>}

      {tab === 'diseases' && <section className="card health-panel">
        <div className="card-head"><div><h2>Disease reporting</h2><p className="muted small">Conditions recorded between the selected dates.</p></div>
          <button className="btn btn-outline btn-sm" onClick={exportDiseaseReport}><Download size={16} /> Export CSV</button>
        </div>
        <div className="health-date-toolbar">
          <div className="health-date-filters">
          <Field label="From" htmlFor="disease-from"><input id="disease-from" className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To" htmlFor="disease-to"><input id="disease-to" className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
          <div className="health-range-actions" aria-label="Quick date ranges">
            <button type="button" className={quickRange === 'year' ? 'is-selected' : ''} onClick={() => { setFrom(`${todayStr().slice(0, 4)}-01-01`); setTo(todayStr()); }}>This year</button>
            <button type="button" className={quickRange === 'last30' ? 'is-selected' : ''} onClick={() => { setFrom(addDays(todayStr(), -29)); setTo(todayStr()); }}>Last 30 days</button>
            <button type="button" className={quickRange === 'month' ? 'is-selected' : ''} onClick={() => { setFrom(startOfMonth(todayStr())); setTo(todayStr()); }}>This month</button>
          </div>
        </div>
        <p className="health-date-range-label">{dateRangeLabel}</p>
        {diseases.length ? <div className="table-wrap"><table className="table health-disease-table">
          <thead><tr><th>Disease</th><th className="num">Cases</th><th className="num">Animals</th>          {showCosts && <th className="num">Total cost</th>}</tr></thead>
          <tbody>{diseases.map((row) => <tr key={row.label}>
            <td><span>{row.label}</span><div className="health-disease-bar" aria-label={`${Math.round((row.cases / totalDiseaseCases) * 100)}% of cases`}><i style={{ width: `${(row.cases / totalDiseaseCases) * 100}%` }} /></div></td>
            <td className="num">{row.cases}</td><td className="num">{row.animals}</td>
            {showCosts && <td className="num"><small>{currency}</small> {row.totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>}
          </tr>)}</tbody>
        </table></div> : <HealthEmpty sentence={`No diseases recorded between ${formatHealthDate(from)} and ${formatHealthDate(to)}.`} action="Log treatment" onAction={() => setSheet({})} />}
      </section>}
      {sheet && <TreatmentSheet animal={sheet.animal} editRecord={sheet.editRecord} onClose={() => setSheet(null)} onSaved={onSaved} />}
    </div>
  );
}
