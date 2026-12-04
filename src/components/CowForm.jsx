import { useEffect, useState } from 'react';
import { Alert, Field } from './ui';
import { BREEDS } from '../utils/constants';
import { isValidDateStr, todayStr } from '../utils/dates';
import { createCow, listCows, updateCow, uploadCowPhoto } from '../services/cowService';
import { useAuth } from '../context/AuthContext';

export default function CowForm({ cow, onSaved, onCancel }) {
  const { farm } = useAuth();
  const editing = Boolean(cow);
  const [f, setF] = useState({
    name: cow?.name ?? '', ear_tag: cow?.ear_tag ?? '', breed: cow?.breed ?? '',
    date_of_birth: cow?.date_of_birth ?? '', weight: cow?.weight ?? '', status: cow?.status ?? 'ACTIVE', notes: cow?.notes ?? '',
    sex: cow?.sex ?? 'female', category: cow?.category ?? 'cow', source: cow?.source ?? 'other',
    reproductive_status: cow?.reproductive_status ?? 'open', lactation_status: cow?.lactation_status ?? 'not_applicable',
    dam_id: cow?.dam_id ?? '', sire_id: cow?.sire_id ?? '', sire_name: cow?.sire_name ?? '',
  });
  const [animals, setAnimals] = useState([]);
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  useEffect(() => {
    let alive = true;
    listCows(farm.id)
      .then((rows) => alive && setAnimals(rows.filter((animal) => animal.id !== cow?.id)))
      .catch((error) => alive && setFormError(error.message));
    return () => { alive = false; };
  }, [farm.id, cow?.id]);

  const onFile = (e) => {
    const picked = e.target.files?.[0];
    if (!picked) return setFile(null);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(picked.type)) {
      setErrors((x) => ({ ...x, photo: 'Choose a JPG, PNG or WebP picture.' }));
      return setFile(null);
    }
    if (picked.size > 5 * 1024 * 1024) {
      setErrors((x) => ({ ...x, photo: 'The picture must be smaller than 5 MB.' }));
      return setFile(null);
    }
    setErrors((x) => ({ ...x, photo: undefined }));
    setFile(picked);
  };

  const validate = () => {
    const e = {};
    if (!f.name.trim()) e.name = 'Enter the cow\'s name.';
    if (!f.ear_tag.trim()) e.ear_tag = 'Enter the ear tag or ID number.';
    if (!f.breed.trim()) e.breed = 'Choose or type the breed.';
    if (!isValidDateStr(f.date_of_birth)) e.date_of_birth = 'Enter the date of birth.';
    else if (f.date_of_birth > todayStr()) e.date_of_birth = 'The date of birth cannot be in the future.';
    if (f.weight !== '' && !(Number(f.weight) > 0)) e.weight = 'Weight must be a number greater than zero.';
    if (errors.photo) e.photo = errors.photo;
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev) => {
    ev.preventDefault();
    setFormError('');
    if (!validate()) return;
    setBusy(true);
    try {
      const payload = {
        name: f.name.trim(), ear_tag: f.ear_tag.trim().toUpperCase(), breed: f.breed.trim(),
        date_of_birth: f.date_of_birth, weight: f.weight === '' ? null : Number(f.weight),
        status: f.status, notes: f.notes.trim() || null,
        tag_number: f.ear_tag.trim().toUpperCase(),
        sex: f.sex, category: f.category, source: f.source,
        reproductive_status: f.reproductive_status, lactation_status: f.lactation_status,
        dam_id: f.dam_id || null, sire_id: f.sire_id || null, sire_name: f.sire_name.trim() || null,
      };
      if (file) payload.photo_url = await uploadCowPhoto(farm.id, file);
      const saved = editing ? await updateCow(cow.id, payload) : await createCow({ ...payload, farm_id: farm.id });
      onSaved(saved, editing);
    } catch (e) {
      setFormError(e.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      {formError && <Alert>{formError}</Alert>}
      <div className="form-grid">
        <Field label="Cow name" htmlFor="name" required error={errors.name}>
          <input id="name" className={`input ${errors.name ? 'invalid' : ''}`} value={f.name} onChange={set('name')} />
        </Field>
        <Field label="Ear tag / ID number" htmlFor="ear_tag" required error={errors.ear_tag} hint="Must be different for every cow.">
          <input id="ear_tag" className={`input ${errors.ear_tag ? 'invalid' : ''}`} value={f.ear_tag} onChange={set('ear_tag')} />
        </Field>
        <Field label="Breed" htmlFor="breed" required error={errors.breed}>
          <input id="breed" list="breeds" className={`input ${errors.breed ? 'invalid' : ''}`} value={f.breed} onChange={set('breed')} />
          <datalist id="breeds">{BREEDS.map((b) => <option key={b} value={b} />)}</datalist>
        </Field>
        <Field label="Sex" htmlFor="sex" required>
          <select id="sex" className="input" value={f.sex} onChange={(e) => setF((current) => ({
            ...current,
            sex: e.target.value,
            category: e.target.value === 'male' && ['cow', 'heifer'].includes(current.category)
              || e.target.value === 'female' && ['bull', 'steer'].includes(current.category) ? 'calf' : current.category,
            lactation_status: e.target.value === 'male' && current.lactation_status === 'milking' ? 'not_applicable' : current.lactation_status,
          }))}>
            <option value="female">Female</option><option value="male">Male</option>
          </select>
        </Field>
        <Field label="Group" htmlFor="category" required>
          <select id="category" className="input" value={f.category} onChange={set('category')}>
            <option value="calf">Calf</option>
            {f.sex === 'female'
              ? <><option value="heifer">Heifer</option><option value="cow">Cow</option></>
              : <><option value="bull">Bull</option><option value="steer">Steer</option></>}
          </select>
        </Field>
        <Field label="Date of birth" htmlFor="dob" required error={errors.date_of_birth}>
          <input id="dob" type="date" max={todayStr()} className={`input ${errors.date_of_birth ? 'invalid' : ''}`} value={f.date_of_birth} onChange={set('date_of_birth')} />
        </Field>
        <Field label="Status" htmlFor="status" required>
          <select id="status" className="input" value={f.status} onChange={set('status')} disabled={cow?.lifecycle_status && cow.lifecycle_status !== 'active'}>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
          </select>
        </Field>
        <Field label="Source" htmlFor="source" required>
          <select id="source" className="input" value={f.source} onChange={set('source')}>
            <option value="born_on_farm">Born on farm</option><option value="purchased">Purchased</option><option value="other">Other</option>
          </select>
        </Field>
        <Field label="Reproductive status" htmlFor="reproductive_status">
          <select id="reproductive_status" className="input" value={f.reproductive_status} onChange={set('reproductive_status')}>
            <option value="open">Open</option><option value="served">Served</option><option value="pregnant">Pregnant</option>
            <option value="dry">Dry</option><option value="fresh">Fresh</option>
          </select>
        </Field>
        <Field label="Lactation status" htmlFor="lactation_status">
          <select id="lactation_status" className="input" value={f.lactation_status} onChange={set('lactation_status')}>
            <option value="not_applicable">Not applicable</option><option value="milking">Milking</option><option value="dry">Dry</option>
          </select>
        </Field>
        <Field label="Dam" htmlFor="dam_id">
          <select id="dam_id" className="input" value={f.dam_id} onChange={set('dam_id')}>
            <option value="">Not recorded</option>
            {animals.filter((animal) => animal.sex === 'female').map((animal) => <option key={animal.id} value={animal.id}>{animal.name} ({animal.ear_tag})</option>)}
          </select>
        </Field>
        <Field label="Sire" htmlFor="sire_id">
          <select id="sire_id" className="input" value={f.sire_id} onChange={set('sire_id')}>
            <option value="">Not recorded</option>
            {animals.filter((animal) => animal.sex === 'male').map((animal) => <option key={animal.id} value={animal.id}>{animal.name} ({animal.ear_tag})</option>)}
          </select>
        </Field>
        <Field label="Sire name (if not in herd)" htmlFor="sire_name">
          <input id="sire_name" className="input" value={f.sire_name} onChange={set('sire_name')} />
        </Field>
        <Field label="Weight (kg)" htmlFor="weight" error={errors.weight}>
          <input id="weight" type="number" inputMode="decimal" step="0.1" min="0" className={`input ${errors.weight ? 'invalid' : ''}`} value={f.weight} onChange={set('weight')} />
        </Field>
        <Field label="Photograph" htmlFor="photo" error={errors.photo} className="full" hint={editing && cow.photo_url ? 'Choose a new picture to replace the current one.' : 'Optional. JPG, PNG or WebP, up to 5 MB.'}>
          <input id="photo" type="file" accept="image/jpeg,image/png,image/webp" className="input" onChange={onFile} />
        </Field>
        <Field label="Notes" htmlFor="notes" className="full">
          <textarea id="notes" className="input" value={f.notes} onChange={set('notes')} />
        </Field>
      </div>
      <div className="form-actions">
        <button type="button" className="btn btn-outline" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add cow'}</button>
      </div>
    </form>
  );
}
