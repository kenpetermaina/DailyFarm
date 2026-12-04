import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PawPrint, Plus, Search, MoreHorizontal, Filter } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { listCows, updateCow } from '../services/cowService';
import { fetchAllRecords } from '../services/milkService';
import { listHealthRecords } from '../services/healthService';
import { addDays, formatDate, todayStr } from '../utils/dates';
import { num } from '../utils/format';
import { Alert, EmptyState, PageHeader, Spinner } from '../components/ui';
import { ConfirmDialog, Modal } from '../components/Modal';
import CowForm from '../components/CowForm';

function ageLabel(date) {
  if (!date) return '—';
  const birth = new Date(`${date}T00:00:00`);
  const today = new Date(`${todayStr()}T00:00:00`);
  const months = Math.max(0, (today.getFullYear() - birth.getFullYear()) * 12 + today.getMonth() - birth.getMonth());
  return months < 12 ? `${months} mo` : `${Math.floor(months / 12)} yr ${months % 12} mo`;
}

export function CowAvatar({ cow }) {
  return cow.photo_url
    ? <img className="cow-thumb" src={cow.photo_url} alt={cow.name} />
    : <span className="cow-thumb cow-initial" aria-hidden="true">{cow.name?.trim().charAt(0).toUpperCase() || '?'}</span>;
}

function groupLabel(cow) {
  if (cow.category === 'calf') return 'Calf';
  if (cow.category === 'heifer') return 'Heifer';
  if (cow.category === 'bull') return 'Bull';
  if (cow.category === 'cow' && cow.lactation_status === 'milking') return 'Milking';
  if (cow.category === 'cow' && cow.lactation_status === 'dry') return 'Dry';
  return 'Unassigned';
}

function displayBreed(breed) {
  return breed ? breed.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) : '—';
}

function statusLabel(cow) {
  if (cow.lifecycle_status && cow.lifecycle_status !== 'active') return cow.lifecycle_status;
  return cow.status === 'ACTIVE' ? 'Active' : 'Inactive';
}

function reproductionLabel(value) {
  return ({ open: 'Open', served: 'Served', pregnant: 'Pregnant', dry: 'Dry', fresh: 'Fresh' })[value] || '—';
}

export default function Cows() {
  const { farm, role } = useAuth();
  const { version, notifyChange } = useData();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [cows, setCows] = useState([]);
  const [lastMilk, setLastMilk] = useState(new Map());
  const [healthSummary, setHealthSummary] = useState(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [lifecycle, setLifecycle] = useState('ALL');
  const [healthFilter, setHealthFilter] = useState('ALL');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [editing, setEditing] = useState(null); // cow object, or 'new'
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      listCows(farm.id),
      role === 'vet' ? Promise.resolve([]) : fetchAllRecords(farm.id, { from: addDays(todayStr(), -30), to: todayStr() }),
      listHealthRecords(farm.id, { includeCosts: false }),
    ])
      .then(([animals, records, healthRecords]) => {
        if (!alive) return;
        const latest = new Map();
        records.forEach((record) => {
          const previous = latest.get(record.cow_id);
          if (!previous || record.record_date > previous.record_date
            || (record.record_date === previous.record_date && record.created_at > previous.created_at)) {
            latest.set(record.cow_id, record);
          }
        });
        const health = new Map();
        healthRecords.forEach((record) => {
          const current = health.get(record.animal_id) || { last: null, withdrawalUntil: null };
          if (!current.last || record.record_date > current.last.record_date) current.last = record;
          if (record.withdrawal_until >= todayStr()
            && (!current.withdrawalUntil || record.withdrawal_until > current.withdrawalUntil)) {
            current.withdrawalUntil = record.withdrawal_until;
          }
          health.set(record.animal_id, current);
        });
        setCows(animals);
        setLastMilk(latest);
        setHealthSummary(health);
        setError('');
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [farm.id, version, role]);

  // Dashboard "Add Cow" quick action opens the form directly
  useEffect(() => {
    if (params.get('new')) { setEditing('new'); setParams({}, { replace: true }); }
  }, [params, setParams]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cows.filter((c) =>
      (status === 'ALL' || c.status === status) &&
      (category === 'ALL' || groupLabel(c).toLowerCase() === category) &&
      (lifecycle === 'ALL' || (lifecycle === 'active'
        ? !c.lifecycle_status || c.lifecycle_status === 'active'
        : c.lifecycle_status === lifecycle)) &&
      (healthFilter === 'ALL' || (healthFilter === 'withdrawal' && healthSummary.get(c.id)?.withdrawalUntil)) &&
      (!q || c.name.toLowerCase().includes(q) || c.ear_tag.toLowerCase().includes(q) || (c.breed || '').toLowerCase().includes(q)));
  }, [cows, search, status, category, lifecycle, healthFilter, healthSummary]);
  const activeCows = cows.filter((cow) => cow.status === 'ACTIVE' && (!cow.lifecycle_status || cow.lifecycle_status === 'active'));
  const knownGroups = ['Milking', 'Dry', 'Heifer', 'Calf', 'Bull'];
  const groupCounts = knownGroups.map((label) => [label, activeCows.filter((cow) => groupLabel(cow) === label).length]);
  const assignedCount = groupCounts.reduce((total, [, count]) => total + count, 0);
  if (assignedCount < activeCows.length) groupCounts.push(['Unassigned', activeCows.length - assignedCount]);

  const onSaved = useCallback((cow, wasEdit) => {
    setEditing(null);
    toast.success(wasEdit ? `${cow.name} was updated.` : `${cow.name} was added to your farm.`);
    notifyChange();
  }, [toast, notifyChange]);

  const exportCsv = () => {
    const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Tag', 'Name', 'Group', 'Sex', 'Breed', 'Date of birth', 'Lifecycle status', 'Reproductive status',
        ...(role === 'vet' ? [] : ['Last milk (L)'])],
      ...shown.map((animal) => [
        animal.ear_tag, animal.name, animal.category, animal.sex, animal.breed,
        animal.date_of_birth, animal.lifecycle_status, animal.reproductive_status,
        ...(role === 'vet' ? [] : [lastMilk.get(animal.id)?.quantity ?? '']),
      ]),
    ];
    const csv = lines.map((row) => row.map(escape).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'dairyfarm-herd.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const toggleStatus = async () => {
    const cow = confirm;
    setBusy(true);
    try {
      await updateCow(cow.id, { status: cow.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' });
      toast.success(cow.status === 'ACTIVE' ? `${cow.name} was deactivated. Past records are kept.` : `${cow.name} is active again.`);
      notifyChange();
    } catch (e) { toast.error(e.message); }
    setBusy(false);
    setConfirm(null);
  };

  const openRow = (event, cow) => {
    if (event.target.closest('a, button, summary, details')) return;
    navigate(`/cows/${cow.id}`);
  };

  const onRowKeyDown = (event, cow) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      navigate(`/cows/${cow.id}`);
    }
  };

  return (
    <div className="herd-page">
      <PageHeader title="Herd" subtitle={`${activeCows.length} active · ${cows.length} total`}>
        <button className="btn btn-outline btn-sm" onClick={exportCsv}>Export CSV</button>
        {role !== 'vet' && <button className="btn" onClick={() => setEditing('new')}><Plus size={18} /> Add cow</button>}
      </PageHeader>
      {error && <Alert>{error}</Alert>}

      <div className="herd-counts" aria-label="Active herd counts">
        {groupCounts.map(([label, count]) => <div key={label}><span>{label}</span><b>{count}</b></div>)}
      </div>

      <div className="herd-toolbar">
        <button type="button" className="herd-filter-toggle btn btn-outline btn-sm" aria-expanded={filtersOpen}
          aria-controls="herd-filter-row" onClick={() => setFiltersOpen((open) => !open)}>
          <Filter size={15} /> Filter
        </button>
        <div id="herd-filter-row" className={`herd-filter-row ${filtersOpen ? 'is-open' : ''}`}>
          <label className="sr-only" htmlFor="herd-search">Search animals</label>
          <div className="input-icon herd-search">
            <Search size={16} />
            <input id="herd-search" className="input" placeholder="Name, tag or breed" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <label className="sr-only" htmlFor="herd-record-status">Record status</label>
          <select id="herd-record-status" aria-label="Record status" className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ALL">All records</option><option value="ACTIVE">Active only</option><option value="INACTIVE">Inactive only</option>
          </select>
          <label className="sr-only" htmlFor="herd-group">Group</label>
          <select id="herd-group" aria-label="Group" className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="ALL">All groups</option>
            <option value="milking">Milking</option><option value="dry">Dry</option><option value="heifer">Heifer</option>
            <option value="calf">Calf</option><option value="bull">Bull</option><option value="unassigned">Unassigned</option>
          </select>
          <label className="sr-only" htmlFor="herd-lifecycle">Animal status</label>
          <select id="herd-lifecycle" aria-label="Animal status" className="input" value={lifecycle} onChange={(e) => setLifecycle(e.target.value)}>
            <option value="ALL">All statuses</option><option value="active">In herd</option><option value="sold">Sold</option>
            <option value="dead">Dead</option><option value="culled">Culled</option><option value="transferred">Transferred</option>
          </select>
          <label className="sr-only" htmlFor="herd-health-filter">Health status</label>
          <select id="herd-health-filter" className="input" value={healthFilter} onChange={(e) => setHealthFilter(e.target.value)}>
            <option value="ALL">All health statuses</option><option value="withdrawal">Milk withdrawal active</option>
          </select>
        </div>
      </div>

      {loading ? <Spinner label="Loading herd…" /> : shown.length === 0 ? (
          cows.length === 0 ? (
            <EmptyState icon={PawPrint} title="No animals yet">
              Add your animals to keep herd and milk records together.
            </EmptyState>
          ) : <EmptyState icon={Search} title="No cows match your search">Try a different name or filter.</EmptyState>
        ) : (
          <div className="table-wrap herd-table-wrap">
            <table className={`table herd-table ${role === 'vet' ? 'herd-table-vet' : ''}`}>
              <thead><tr><th>Animal</th><th>Tag</th><th>Group</th><th>Breed</th><th>Age</th><th className="num">Last milk (L)</th><th>Last treated</th><th>Reproduction</th><th>Status</th><th /></tr></thead>
              <tbody>
                {shown.map((c) => (
                  <tr key={c.id} tabIndex={0} aria-label={`View ${c.name}, tag ${c.ear_tag}`}
                    onClick={(event) => openRow(event, c)} onKeyDown={(event) => onRowKeyDown(event, c)}>
                    <td data-label="Animal">
                      <div className="cow-cell"><CowAvatar cow={c} /><div className="herd-animal-name"><b>{c.name}</b>
                        {c.is_sample && <span className="badge badge-sample">Sample</span>}</div></div>
                    </td>
                    <td data-label="Tag">{c.ear_tag}</td>
                    <td data-label="Group">{groupLabel(c)}</td>
                    <td data-label="Breed">{displayBreed(c.breed)}</td>
                    <td data-label="Age" className="nowrap">{ageLabel(c.date_of_birth)}</td>
                    <td data-label="Last milk" className="num">{lastMilk.has(c.id) ? num(lastMilk.get(c.id).quantity) : '—'}</td>
                    <td data-label="Last treated">
                      {healthSummary.get(c.id)?.last ? formatDate(healthSummary.get(c.id).last.record_date) : '—'}
                      {healthSummary.get(c.id)?.withdrawalUntil && <span className="herd-withdrawal-tag">Withdrawal</span>}
                    </td>
                    <td data-label="Reproduction">
                      <span className={`status-tag reproductive-${c.reproductive_status || 'unknown'}`}>{reproductionLabel(c.reproductive_status)}</span>
                    </td>
                    <td data-label="Status"><span className={`status-tag animal-status ${statusLabel(c) === 'Active' ? 'is-active' : ''}`}>{statusLabel(c)}</span></td>
                    <td data-label="Actions" className="herd-actions">
                      <Link className="herd-view-link" to={`/cows/${c.id}`} onClick={(event) => event.stopPropagation()}>View</Link>
                      {role !== 'vet' && <details className="row-menu" onClick={(event) => event.stopPropagation()}>
                        <summary aria-label={`More actions for ${c.name}`} onKeyDown={(event) => event.stopPropagation()}>
                          <MoreHorizontal size={19} />
                        </summary>
                        <div className="row-menu-items" role="menu">
                          <button type="button" role="menuitem" onClick={(event) => {
                            event.currentTarget.closest('details').open = false;
                            setEditing(c);
                          }}>Edit</button>
                          {(!c.lifecycle_status || c.lifecycle_status === 'active') && <button type="button" role="menuitem" onClick={(event) => {
                            event.currentTarget.closest('details').open = false;
                            setConfirm(c);
                          }}>{c.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}</button>}
                        </div>
                      </details>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      {editing && (
        <Modal title={editing === 'new' ? 'Add a cow' : `Edit ${editing.name}`} onClose={() => setEditing(null)}>
          <CowForm cow={editing === 'new' ? null : editing} onSaved={onSaved} onCancel={() => setEditing(null)} />
        </Modal>
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.status === 'ACTIVE' ? `Deactivate ${confirm.name}?` : `Reactivate ${confirm.name}?`}
          message={confirm.status === 'ACTIVE'
            ? `${confirm.name} will no longer appear when recording milk. All past milk records are kept.`
            : `${confirm.name} will appear again when recording milk.`}
          confirmLabel={confirm.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
          danger={confirm.status === 'ACTIVE'} busy={busy} onConfirm={toggleStatus} onCancel={() => setConfirm(null)} />
      )}
    </div>
  );
}
