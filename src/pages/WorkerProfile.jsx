import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import {
  createWorkerIdSignedUrl, getWorker, removeWorkerIdPhotos, setWorkerStatus, softDeleteWorker,
} from '../services/workerService';
import { formatDate } from '../utils/dates';
import { Alert } from '../components/ui';
import WorkerSheet from '../components/WorkerSheet';

function maskId(value) {
  return value ? `**** ${value.replace(/\s/g, '').slice(-4)}` : '—';
}

export default function WorkerProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { farm, user, role } = useAuth();
  const { notifyChange } = useData();
  const toast = useToast();
  const [worker, setWorker] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [showId, setShowId] = useState(false);
  const [viewer, setViewer] = useState(null);
  const [thumbnailUrls, setThumbnailUrls] = useState({});

  useEffect(() => {
    let active = true;
    getWorker(farm.id, id, role === 'owner').then((row) => {
      if (active) { setWorker(row); setError(row ? '' : 'Worker not found.'); }
    }).catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [farm.id, id, role]);

  useEffect(() => {
    if (!viewer) return undefined;
    const timer = setTimeout(() => setViewer(null), 60000);
    return () => clearTimeout(timer);
  }, [viewer]);

  useEffect(() => {
    if (!worker) return undefined;
    let active = true;
    const timer = setTimeout(() => setThumbnailUrls({}), 60000);
    Promise.all(['front', 'back'].map(async (side) => {
      const path = worker[`id_photo_${side}_path`];
      if (!path) return [side, ''];
      try { return [side, await createWorkerIdSignedUrl(farm.id, worker.id, path, side)]; }
      catch (e) {
        toast.error(`Could not load the ${side} ID photo: ${e.message}`);
        return [side, ''];
      }
    })).then((entries) => {
      if (active) setThumbnailUrls(Object.fromEntries(entries));
    });
    return () => { active = false; clearTimeout(timer); };
  }, [farm.id, worker?.id, worker?.id_photo_front_path, worker?.id_photo_back_path, toast]);

  const refresh = async () => {
    const row = await getWorker(farm.id, id, role === 'owner');
    setWorker(row);
    setEditing(false);
  };
  const viewIdPhoto = async (side) => {
    const path = worker?.[side === 'front' ? 'id_photo_front_path' : 'id_photo_back_path'];
    if (!path) return;
    try { setViewer(await createWorkerIdSignedUrl(farm.id, worker.id, path, side)); }
    catch (e) { toast.error(`Could not open ID photo: ${e.message}`); }
  };
  const markInactive = async () => {
    if (!window.confirm(`Mark ${worker.full_name} as inactive? They will stay in your records.`)) return;
    try {
      setWorker(await setWorkerStatus(farm.id, worker.id, 'inactive', role === 'owner'));
      toast.success(`${worker.full_name} is now inactive.`);
      notifyChange();
    } catch (e) {
      if (e.committed && e.worker) {
        setWorker(e.worker);
        notifyChange();
      }
      toast.error(e.message);
    }
  };
  const remove = async () => {
    if (!window.confirm(`Remove ${worker.full_name} and permanently delete their ID photos? This cannot be undone. Their worker record will be soft-deleted.`)) return;
    try {
      await removeWorkerIdPhotos(farm.id, worker.id, [worker.id_photo_front_path, worker.id_photo_back_path]);
      await softDeleteWorker(farm.id, worker.id);
      notifyChange();
      navigate('/workers', { replace: true });
    } catch (e) {
      if (e.workerRemoved) {
        notifyChange();
        navigate('/workers', { replace: true });
      }
      toast.error(e.message);
    }
  };

  if (loading) return <div className="worker-profile-skeleton" role="status" aria-label="Loading worker profile"><i /><i /><i /></div>;
  if (error || !worker) return <div className="worker-page"><Alert>{error || 'Worker not found.'}</Alert><Link className="btn btn-outline" to="/workers">Back to workers</Link></div>;

  const age = worker.date_of_birth
    ? Math.max(0, Math.floor((Date.now() - new Date(`${worker.date_of_birth}T00:00:00`).getTime()) / 31557600000))
    : worker.age_estimate;
  return <div className="worker-page">
    <p className="worker-back"><Link to="/workers" className="btn btn-outline btn-sm"><ArrowLeft size={16} /> Workers</Link></p>
    <header className="worker-profile-head">
      <span className="worker-avatar worker-avatar-large">{worker.full_name.trim().charAt(0).toUpperCase()}</span>
      <div className="worker-profile-title">
        <h1>{worker.full_name}</h1>
        <p>{worker.job_title || 'Worker'} · <span className={`worker-status is-${worker.status}`}>{worker.status === 'active' ? 'Active' : 'Inactive'}</span></p>
        <div className="worker-contact">
          {worker.phone && <a href={`tel:${worker.phone}`}>{worker.phone}</a>}
          {worker.location && <span>{worker.location}</span>}
        </div>
      </div>
      <div className="worker-profile-actions">
        <button type="button" className="btn btn-outline" onClick={() => setEditing(true)}><Pencil size={16} /> Edit</button>
        {worker.status === 'active' && <button type="button" className="btn btn-outline" onClick={markInactive}>Mark inactive</button>}
        <button type="button" className="worker-danger-link" onClick={remove}>Remove</button>
      </div>
    </header>
    <section className="worker-details-panel" aria-label="Worker details">
      <div><span>Age</span><b>{age ? `${age} years` : 'Not recorded'}</b></div>
      <div><span>Start date</span><b>{worker.start_date ? formatDate(worker.start_date).replace(/^0/, '') : 'Not recorded'}</b></div>
      <div><span>Emergency contact</span><b>{worker.emergency_contact_name || 'Not recorded'}</b>
        {worker.emergency_contact_phone && <a href={`tel:${worker.emergency_contact_phone}`}>{worker.emergency_contact_phone}</a>}</div>
      {role === 'owner' && <div><span>Monthly pay</span><b>{worker.monthly_pay == null ? 'Not recorded' : `${farm?.currency || 'KES'} ${Number(worker.monthly_pay).toLocaleString()}`}</b></div>}
      {worker.notes && <div className="worker-notes"><span>Notes</span><p>{worker.notes}</p></div>}
    </section>
    <section className="worker-id-panel">
      <div className="worker-id-heading">
        <h2>ID details</h2>
        <span className="worker-id-number">{showId ? worker.id_number || 'Not recorded' : maskId(worker.id_number)}</span>
        {worker.id_number && <button className="worker-text-link" type="button" onClick={() => setShowId((visible) => !visible)}>{showId ? 'Hide' : 'Show'}</button>}
      </div>
      <div className="worker-id-photos">
        {['front', 'back'].map((side) => worker[side === 'front' ? 'id_photo_front_path' : 'id_photo_back_path'] && (
          <button type="button" key={side} className="worker-id-thumbnail" onClick={() => viewIdPhoto(side)} aria-label={`View ${side} of ID`}>
            {thumbnailUrls[side] ? <img src={thumbnailUrls[side]} alt="" referrerPolicy="no-referrer" /> : <span>{side} of ID</span>}
          </button>
        ))}
        {!worker.id_photo_front_path && !worker.id_photo_back_path && <p className="muted small">No ID photos uploaded.</p>}
      </div>
    </section>
    {viewer && <div className="worker-photo-viewer" role="dialog" aria-modal="true" aria-label="ID photo viewer" onClick={() => setViewer(null)}>
      <button type="button" className="worker-viewer-close" onClick={() => setViewer(null)} aria-label="Close photo">×</button>
      <img src={viewer} alt="Worker ID photo" referrerPolicy="no-referrer" />
      <span>Private photo link expires in 60 seconds.</span>
    </div>}
    {editing && <WorkerSheet farm={farm} user={user} role={role} worker={worker} onClose={() => setEditing(false)} onPersisted={notifyChange} onSaved={refresh} />}
  </div>;
}
