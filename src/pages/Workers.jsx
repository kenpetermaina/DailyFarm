import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { listWorkers } from '../services/workerService';
import { formatDate } from '../utils/dates';
import { Alert, PageHeader } from '../components/ui';
import WorkerSheet from '../components/WorkerSheet';

function maskId(value) {
  if (!value) return '—';
  return `**** ${value.replace(/\s/g, '').slice(-4)}`;
}

function WorkerSkeleton() {
  return <div className="worker-skeleton" aria-label="Loading workers" role="status">
    {Array.from({ length: 5 }, (_, index) => <i key={index} />)}
  </div>;
}

export default function Workers() {
  const { farm, user, role } = useAuth();
  const navigate = useNavigate();
  const { version, notifyChange } = useData();
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [sheet, setSheet] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    listWorkers(farm.id)
      .then((rows) => { if (active) { setWorkers(rows); setError(''); } })
      .catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [farm.id, version]);

  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return workers.filter((worker) => (status === 'all' || worker.status === status)
      && (!query || worker.full_name.toLowerCase().includes(query)
        || (worker.phone || '').toLowerCase().includes(query)
        || (worker.id_number || '').toLowerCase().includes(query)));
  }, [workers, search, status]);
  const active = workers.filter((worker) => worker.status === 'active').length;
  const inactive = workers.length - active;
  const saved = () => setSheet(null);

  return <div className="workers-page">
    <PageHeader title="Workers" subtitle={`${active} active - ${inactive} inactive`}>
      <button type="button" className="btn" onClick={() => setSheet({})}><Plus size={18} /> Add worker</button>
    </PageHeader>
    {error && <Alert>{error}</Alert>}
    <div className="workers-filters">
      <div className="input-icon">
        <Search size={16} />
        <input aria-label="Search workers" className="input" placeholder="Search name, phone or ID number" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      <select aria-label="Filter by status" className="input" value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
      </select>
    </div>
    {loading ? <WorkerSkeleton /> : shown.length === 0 ? (
      <div className="worker-empty">
        <p>{workers.length ? 'No workers match these filters.' : 'No workers have been added to this farm.'}</p>
        {!workers.length && <button className="worker-text-link" type="button" onClick={() => setSheet({})}>Add worker</button>}
      </div>
    ) : (
      <div className="table-wrap worker-table-wrap">
        <table className="table worker-table">
          <thead><tr><th>Worker</th><th>Job title</th><th>Phone</th><th>Location</th><th>Start date</th><th>ID number</th><th>Status</th></tr></thead>
          <tbody>{shown.map((worker) => (
            <tr key={worker.id} className="worker-row" tabIndex={0} aria-label={`View ${worker.full_name}`}
              onClick={() => navigate(`/workers/${worker.id}`)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); navigate(`/workers/${worker.id}`); }
              }}>
              <td data-label="Worker"><Link className="worker-name-link" to={`/workers/${worker.id}`} onClick={(event) => event.stopPropagation()}>
                <span className="worker-avatar">{worker.full_name.trim().charAt(0).toUpperCase()}</span><b>{worker.full_name}</b>
              </Link></td>
              <td data-label="Job title">{worker.job_title || '—'}</td>
              <td data-label="Phone">{worker.phone ? <a href={`tel:${worker.phone}`} onClick={(event) => event.stopPropagation()}>{worker.phone}</a> : '—'}</td>
              <td data-label="Location">{worker.location || '—'}</td>
              <td data-label="Start date">{worker.start_date ? formatDate(worker.start_date).replace(/^0/, '') : '—'}</td>
              <td data-label="ID number">{maskId(worker.id_number)}</td>
              <td data-label="Status"><span className={`worker-status is-${worker.status}`}>{worker.status === 'active' ? 'Active' : 'Inactive'}</span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    )}
    {sheet && <WorkerSheet farm={farm} user={user} role={role} worker={sheet.worker} onClose={() => setSheet(null)} onPersisted={notifyChange} onSaved={saved} />}
  </div>;
}
