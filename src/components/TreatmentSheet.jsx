import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { listCows } from '../services/cowService';
import { addVeterinarian, createTreatment, listVeterinarians, updateTreatment } from '../services/healthService';
import { addDays, formatDate, todayStr } from '../utils/dates';
import { Alert, Field } from './ui';
import { Modal } from './Modal';

const today = todayStr;
const COMMON_DISEASES = [
  'Mastitis', 'East Coast Fever', 'Foot and mouth', 'Milk fever', 'Bloat', 'Foot rot',
  'Retained placenta', 'Metritis', 'Ketosis', 'Pneumonia', 'Tick infestation',
  'Worms', 'Diarrhoea', 'Injury', 'Other',
];

export default function TreatmentSheet({ onClose, onSaved, animal, editRecord }) {
  const { farm, role, user } = useAuth();
  const canSeeCosts = role === 'owner' || role === 'manager';
  const [online, setOnline] = useState(navigator.onLine);
  const [animals, setAnimals] = useState([]);
  const [vets, setVets] = useState([]);
  const [selected, setSelected] = useState(animal ? [animal.id] : []);
  const [newVet, setNewVet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [record, setRecord] = useState(() => ({
    record_date: editRecord?.record_date || today(),
    veterinarian_id: editRecord?.veterinarian_id || '',
    disease_type: editRecord?.disease_type || '',
    disease_category: editRecord?.disease_category || '',
    symptoms: editRecord?.symptoms || '',
    severity: editRecord?.severity || '',
    medicine: editRecord?.medicine || '',
    dosage: editRecord?.dosage || '',
    route: editRecord?.route || '',
    withdrawal_days: editRecord?.withdrawal_days || 0,
    attachment_url: editRecord?.attachment_url || '',
    notes: editRecord?.notes || '',
    visit_fee: editRecord?.visit_fee ?? '',
    medicine_cost: editRecord?.medicine_cost ?? '',
    payment_status: editRecord?.payment_status || 'unpaid',
    follow_up_date: editRecord?.follow_up_date || '',
    withdrawal_until: editRecord?.withdrawal_until || '',
    recovered_on: editRecord?.recovered_on || '',
  }));
  const [vet, setVet] = useState({ name: '', phone: '', clinic: '' });

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    let active = true;
    Promise.allSettled([listCows(farm.id), listVeterinarians(farm.id)])
      .then(([herdResult, vetsResult]) => {
        if (!active) return;
        if (herdResult.status === 'fulfilled') {
          setAnimals(herdResult.value);
          if (editRecord) setSelected([editRecord.animal_id]);
        } else setError(`Could not load animals: ${herdResult.reason.message}`);
        if (vetsResult.status === 'fulfilled') setVets(vetsResult.value);
        else if (navigator.onLine) setError(`Could not load veterinarians: ${vetsResult.reason.message}`);
      });
    return () => {
      active = false;
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, [farm.id, editRecord]);

  const change = (key) => (event) => setRecord((current) => ({ ...current, [key]: event.target.value }));
  const toggleAnimal = (id) => setSelected((current) => current.includes(id)
    ? current.filter((value) => value !== id) : [...current, id]);

  const save = async (event) => {
    event.preventDefault();
    setError('');
    if (!record.disease_type.trim()) return setError('Enter the condition or treatment reason.');
    if (!selected.length) return setError('Choose at least one animal.');
    if (editRecord && !navigator.onLine) return setError('Treatment changes require an internet connection.');
    if (!navigator.onLine && newVet && vet.name.trim()) {
      return setError('Add the veterinarian when connected, or clear the name to save this treatment offline.');
    }
    setBusy(true);
    try {
      let vetId = record.veterinarian_id;
      if (newVet && vet.name.trim() && navigator.onLine) {
        const createdVet = await addVeterinarian(farm.id, vet);
        vetId = createdVet.id;
      }
      const values = {
        ...record,
        veterinarian_id: vetId || null,
        disease_type: record.disease_type.trim(),
        visit_fee: canSeeCosts ? Number(record.visit_fee || 0) : 0,
        medicine_cost: canSeeCosts ? Number(record.medicine_cost || 0) : 0,
        recovered_on: record.recovered_on || null,
      };
      if (editRecord) {
        if (!canSeeCosts) {
          delete values.visit_fee;
          delete values.medicine_cost;
          delete values.payment_status;
        }
        const saved = await updateTreatment(editRecord.id, farm.id, values, { includeCosts: canSeeCosts });
        onSaved(saved);
      } else {
        const saved = await createTreatment({
          farmId: farm.id, userId: user.id, animalIds: selected, record: values, includeCosts: canSeeCosts && online,
        });
        onSaved(saved);
      }
    } catch (e) {
      setError(e.message || 'The treatment could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={editRecord ? 'Edit treatment' : 'Log veterinary treatment'} onClose={onClose}>
      <form className="treatment-form" onSubmit={save}>
        {error && <Alert>{error}</Alert>}
        {!editRecord && (
          <fieldset className="treatment-animal-picker">
            <legend>Animals treated</legend>
            <div className="treatment-animal-list">
              {animals.map((item) => (
                <label key={item.id} className="treatment-animal-option">
                  <input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggleAnimal(item.id)} />
                  <span><b>{item.name}</b><small>Ear tag {item.ear_tag}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {editRecord && <p className="muted">{animal?.name || 'Animal'} · Ear tag {animal?.ear_tag || '—'}</p>}
        <div className="treatment-fields">
          <Field label="Treatment date" htmlFor="treatment-date" required>
            <input id="treatment-date" className="input" type="date" max={today()} value={record.record_date} onChange={change('record_date')} required />
          </Field>
          <Field label="Condition / treatment" htmlFor="treatment-condition" required>
            <input id="treatment-condition" className="input" list="common-diseases" value={record.disease_type} onChange={change('disease_type')} maxLength={160} required />
            <datalist id="common-diseases">{COMMON_DISEASES.map((disease) => <option key={disease} value={disease} />)}</datalist>
          </Field>
          <Field label="Disease category" htmlFor="treatment-category">
            <input id="treatment-category" className="input" value={record.disease_category} onChange={change('disease_category')} maxLength={100} />
          </Field>
          <Field label="Severity" htmlFor="treatment-severity">
            <select id="treatment-severity" className="input" value={record.severity} onChange={change('severity')}>
              <option value="">Not specified</option><option value="mild">Mild</option><option value="moderate">Moderate</option><option value="severe">Severe</option>
            </select>
          </Field>
          <Field label="Veterinarian" htmlFor="treatment-vet">
            <select id="treatment-vet" className="input" value={record.veterinarian_id} onChange={change('veterinarian_id')}>
              <option value="">Not specified</option>
              {vets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>
          <Field label="Follow-up date" htmlFor="treatment-follow-up">
            <input id="treatment-follow-up" className="input" type="date" value={record.follow_up_date} onChange={change('follow_up_date')} />
          </Field>
          <Field label="Milk withdrawal until" htmlFor="treatment-withdrawal">
            <input id="treatment-withdrawal" className="input" type="date" value={record.withdrawal_until} onChange={change('withdrawal_until')} />
          </Field>
          <Field label="Milk withdrawal days" htmlFor="treatment-withdrawal-days">
            <input id="treatment-withdrawal-days" className="input" type="number" inputMode="numeric" min="0" step="1"
              value={record.withdrawal_days} onChange={(event) => {
                const days = Number(event.target.value || 0);
                setRecord((current) => ({ ...current, withdrawal_days: event.target.value, withdrawal_until: addDays(current.record_date || today(), days) }));
              }} />
            <span className="hint">Milk safe from {record.withdrawal_until ? formatDate(record.withdrawal_until) : 'not set'}</span>
          </Field>
          <Field label="Recovery date" htmlFor="treatment-recovered">
            <input id="treatment-recovered" className="input" type="date" value={record.recovered_on} onChange={change('recovered_on')} />
          </Field>
        </div>
        <div className="treatment-fields">
          <Field label="Medicine" htmlFor="treatment-medicine-name">
            <input id="treatment-medicine-name" className="input" value={record.medicine} onChange={change('medicine')} />
          </Field>
          <Field label="Dosage" htmlFor="treatment-dosage"><input id="treatment-dosage" className="input" value={record.dosage} onChange={change('dosage')} /></Field>
          <Field label="Route" htmlFor="treatment-route"><input id="treatment-route" className="input" value={record.route} onChange={change('route')} /></Field>
        </div>
        <Field label="Symptoms / notes" htmlFor="treatment-symptoms">
          <textarea id="treatment-symptoms" className="input" rows="3" maxLength={2000} value={record.symptoms} onChange={change('symptoms')} />
        </Field>
        {canSeeCosts && online && <div className="treatment-fields treatment-costs">
          <Field label="Visit fee" htmlFor="treatment-fee">
            <input id="treatment-fee" className="input" type="number" inputMode="decimal" min="0" step="0.01" value={record.visit_fee} onChange={change('visit_fee')} />
          </Field>
          <Field label="Medicine cost" htmlFor="treatment-medicine">
            <input id="treatment-medicine" className="input" type="number" inputMode="decimal" min="0" step="0.01" value={record.medicine_cost} onChange={change('medicine_cost')} />
          </Field>
          <Field label="Payment status" htmlFor="treatment-payment">
            <select id="treatment-payment" className="input" value={record.payment_status} onChange={change('payment_status')}>
              <option value="unpaid">Unpaid</option><option value="partial">Partially paid</option><option value="paid">Paid</option>
            </select>
          </Field>
          {!editRecord && selected.length > 1 && <p className="muted small treatment-cost-note">Entered fees are split evenly across the selected animals, to the cent.</p>}
        </div>}
        {canSeeCosts && !online && <p className="muted small">Costs are not saved while offline.</p>}
        <div className="treatment-vet-toggle">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setNewVet((value) => !value)}>
            {newVet ? 'Choose existing veterinarian' : 'Add veterinarian'}
          </button>
        </div>
        {newVet && <div className="treatment-fields">
          <Field label="Veterinarian name" htmlFor="new-vet-name" required>
            <input id="new-vet-name" className="input" value={vet.name} onChange={(e) => setVet({ ...vet, name: e.target.value })} required />
          </Field>
          <Field label="Phone" htmlFor="new-vet-phone">
            <input id="new-vet-phone" className="input" type="tel" inputMode="tel" value={vet.phone} onChange={(e) => setVet({ ...vet, phone: e.target.value })} />
          </Field>
          <Field label="Clinic" htmlFor="new-vet-clinic">
            <input id="new-vet-clinic" className="input" value={vet.clinic} onChange={(e) => setVet({ ...vet, clinic: e.target.value })} />
          </Field>
        </div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : editRecord ? 'Save changes' : 'Save treatment'}</button>
        </div>
      </form>
    </Modal>
  );
}
