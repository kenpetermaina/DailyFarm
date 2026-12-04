import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Baby } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { listCows, updateCow } from '../services/cowService';
import { formatDate, todayStr } from '../utils/dates';
import { Alert, EmptyState, PageHeader, Spinner } from '../components/ui';

function ageLabel(date) {
  if (!date) return '—';
  const birth = new Date(`${date}T00:00:00`);
  const now = new Date(`${todayStr()}T00:00:00`);
  const months = Math.max(0, (now.getFullYear() - birth.getFullYear()) * 12 + now.getMonth() - birth.getMonth());
  return months < 12 ? `${months} mo` : `${Math.floor(months / 12)} yr ${months % 12} mo`;
}

export default function Calves() {
  const { farm, role } = useAuth();
  const { version, notifyChange } = useData();
  const toast = useToast();
  const [animals, setAnimals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    let alive = true;
    listCows(farm.id)
      .then((rows) => alive && setAnimals(rows))
      .catch((requestError) => alive && setError(requestError.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [farm.id, version]);

  const dams = useMemo(() => new Map(animals.map((animal) => [animal.id, animal])), [animals]);
  const calves = animals.filter((animal) => animal.category === 'calf');

  const updateCalf = async (calf, patch, message) => {
    setBusyId(calf.id);
    try {
      await updateCow(calf.id, patch);
      setAnimals((current) => current.map((animal) => animal.id === calf.id ? { ...animal, ...patch } : animal));
      toast.success(message);
      notifyChange();
    } catch (requestError) { toast.error(requestError.message); }
    finally { setBusyId(null); }
  };

  return (
    <>
      <PageHeader title="Calf register" subtitle={`${calves.length} calves recorded`}>
        <Link className="btn btn-outline" to="/cows">Back to herd</Link>
      </PageHeader>
      {error && <Alert>{error}</Alert>}
      <section className="card">
        {loading ? <Spinner label="Loading calves…" /> : calves.length === 0 ? (
          <EmptyState icon={Baby} title="No calves recorded yet">Add an animal and set its group to calf to see it here.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Calf</th><th>Dam</th><th>Born</th><th>Age</th><th>Sex</th><th>Weight</th><th>Notes</th><th>Weaning</th><th /></tr></thead>
              <tbody>
                {calves.map((calf) => (
                  <tr key={calf.id}>
                    <td><Link to={`/cows/${calf.id}`}>{calf.name}</Link><span className="muted"> · {calf.ear_tag}</span></td>
                    <td>{dams.get(calf.dam_id)?.name || '—'}</td>
                    <td className="nowrap">{calf.date_of_birth ? formatDate(calf.date_of_birth) : '—'}</td>
                    <td>{ageLabel(calf.date_of_birth)}</td>
                    <td>{calf.sex === 'male' ? 'Male' : 'Female'}</td>
                    <td>{calf.weight ? `${calf.weight} kg` : '—'}</td>
                    <td>{calf.notes || '—'}</td>
                    <td>{calf.weaned_at ? `Weaned ${formatDate(calf.weaned_at)}` : 'Not weaned'}</td>
                    <td className="actions">
                      {role !== 'vet' && calf.status === 'ACTIVE' && calf.lifecycle_status === 'active' && !calf.weaned_at && (
                        <button className="btn btn-outline btn-sm" disabled={busyId === calf.id}
                          onClick={() => updateCalf(calf, { weaned_at: todayStr() }, `${calf.name} marked as weaned.`)}>Wean</button>
                      )}
                      {role !== 'vet' && calf.sex === 'female' && calf.status === 'ACTIVE' && calf.lifecycle_status === 'active' && (
                        <button className="btn btn-outline btn-sm" disabled={busyId === calf.id}
                          onClick={() => updateCalf(calf, { category: 'heifer' }, `${calf.name} moved to heifers.`)}>Move to heifers</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
