import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Alert, Field } from './ui';
import {
  compressWorkerIdImage, createWorkerIdSignedUrl, hasDuplicateWorkerId, removeWorkerIdPhoto, saveWorker, uploadWorkerId,
} from '../services/workerService';
import { todayStr } from '../utils/dates';

const JOBS = ['Milker', 'Herdsman', 'Feeder', 'Cleaner', 'Driver', 'Manager', 'Other'];
const DIAL_CODES = { KE: '254', TZ: '255', UG: '256', RW: '250', ET: '251', NG: '234' };

function toE164(value, countryCode) {
  const compact = value.replace(/[ ()-]/g, '');
  if (compact.startsWith('+')) return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
  const dial = DIAL_CODES[countryCode] || DIAL_CODES.KE;
  const national = compact.replace(/^0/, '');
  if (!/^\d{7,12}$/.test(national)) return null;
  const international = `+${dial}${national}`;
  return /^\+[1-9]\d{7,14}$/.test(international) ? international : null;
}

function calculateAge(date) {
  if (!date) return null;
  const birth = new Date(`${date}T00:00:00`);
  const today = new Date(`${todayStr()}T00:00:00`);
  return today.getFullYear() - birth.getFullYear()
    - (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate()) ? 1 : 0);
}

export default function WorkerSheet({ farm, user, role, worker, onClose, onSaved, onPersisted = () => {} }) {
  const [values, setValues] = useState(() => ({
    full_name: worker?.full_name || '',
    date_of_birth: worker?.date_of_birth || '',
    age_estimate: worker?.age_estimate ?? '',
    age_mode: worker?.date_of_birth ? 'dob' : 'estimate',
    phone: worker?.phone || '',
    location: worker?.location || '',
    id_number: worker?.id_number || '',
    job_title: worker?.job_title || '',
    start_date: worker?.start_date || todayStr(),
    monthly_pay: role === 'owner' ? worker?.monthly_pay ?? '' : '',
    emergency_contact_name: worker?.emergency_contact_name || '',
    emergency_contact_phone: worker?.emergency_contact_phone || '',
    notes: worker?.notes || '',
    status: worker?.status || 'active',
  }));
  const [photos, setPhotos] = useState({ front: null, back: null });
  const [removedPhotos, setRemovedPhotos] = useState({ front: false, back: false });
  const [previews, setPreviews] = useState({ front: '', back: '' });
  const [storedPreviews, setStoredPreviews] = useState({});
  const previewsRef = useRef(previews);
  const [photoErrors, setPhotoErrors] = useState({});
  const [progress, setProgress] = useState({});
  const [errors, setErrors] = useState({});
  const [consent, setConsent] = useState(false);
  const [savedWorker, setSavedWorker] = useState(worker || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const age = useMemo(() => calculateAge(values.date_of_birth), [values.date_of_birth]);

  useEffect(() => { previewsRef.current = previews; }, [previews]);
  useEffect(() => () => Object.values(previewsRef.current).forEach((url) => url && URL.revokeObjectURL(url)), []);
  const set = (key) => (event) => setValues((current) => ({ ...current, [key]: event.target.value }));

  useEffect(() => {
    if (!worker) return undefined;
    let active = true;
    let expiryTimer;
    Promise.all(['front', 'back'].map(async (side) => {
      const path = worker[`id_photo_${side}_path`];
      if (!path) return [side, ''];
      try { return [side, await createWorkerIdSignedUrl(farm.id, worker.id, path, side)]; }
      catch (e) {
        setPhotoErrors((current) => ({ ...current, [side]: e.message }));
        return [side, ''];
      }
    })).then((entries) => {
      if (active) {
        setStoredPreviews(Object.fromEntries(entries));
        expiryTimer = setTimeout(() => setStoredPreviews({}), 60000);
      }
    });
    return () => { active = false; clearTimeout(expiryTimer); };
  }, [farm.id, worker?.id, worker?.id_photo_front_path, worker?.id_photo_back_path]);

  const selectPhoto = async (side, file) => {
    if (!file) return;
    setPhotoErrors((current) => ({ ...current, [side]: '' }));
    setRemovedPhotos((current) => ({ ...current, [side]: false }));
    try {
      const compressed = await compressWorkerIdImage(file);
      setPhotos((current) => ({ ...current, [side]: compressed }));
      setPreviews((current) => {
        if (current[side]) URL.revokeObjectURL(current[side]);
        return { ...current, [side]: URL.createObjectURL(compressed) };
      });
    } catch (e) {
      setPhotoErrors((current) => ({ ...current, [side]: e.message }));
    }
  };

  const validate = () => {
    const next = {};
    if (!values.full_name.trim()) next.full_name = 'Enter the worker’s full name.';
    const checkedAge = values.age_mode === 'dob' ? age : Number(values.age_estimate);
    if (checkedAge == null || !Number.isInteger(checkedAge) || checkedAge < 14 || checkedAge > 100) {
      next.age = 'Worker age must be between 14 and 100.';
    }
    if (values.phone && !toE164(values.phone, farm?.country_code || 'KE')) next.phone = 'Enter a valid phone number.';
    if ((photos.front || photos.back
      || (worker?.id_photo_front_path && !removedPhotos.front)
      || (worker?.id_photo_back_path && !removedPhotos.back)) && !values.id_number.trim()) {
      next.id_number = 'ID number is required when an ID photo is attached.';
    }
    if (!consent) next.consent = 'Consent is required before saving.';
    if (role === 'owner' && values.monthly_pay !== '' && (!Number.isFinite(Number(values.monthly_pay)) || Number(values.monthly_pay) < 0)) {
      next.monthly_pay = 'Enter a valid non-negative monthly pay amount.';
    }
    if (values.emergency_contact_phone && !toE164(values.emergency_contact_phone, farm?.country_code || 'KE')) {
      next.emergency_contact_phone = 'Enter a valid phone number.';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const uploadPending = async (saved) => {
    const failed = {};
    for (const side of ['front', 'back']) {
      if (!photos[side]) continue;
      try {
        setProgress((current) => ({ ...current, [side]: 1 }));
        await uploadWorkerId(farm.id, saved.id, side, photos[side]);
        setProgress((current) => ({ ...current, [side]: 0 }));
        setPhotos((current) => ({ ...current, [side]: null }));
        setPhotoErrors((current) => ({ ...current, [side]: '' }));
      } catch (e) {
        failed[side] = e.committed ? e.message : 'Photo not uploaded - Retry';
        setProgress((current) => ({ ...current, [side]: 0 }));
      }
    }
    setPhotoErrors((current) => ({ ...current, ...failed }));
    return Object.keys(failed).length === 0;
  };

  const removeMarkedPhotos = async (saved) => {
    for (const side of ['front', 'back']) {
      const path = worker?.[`id_photo_${side}_path`];
      if (removedPhotos[side] && path) await removeWorkerIdPhoto(farm.id, saved.id, side, path);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!validate()) return;
    const phone = values.phone ? toE164(values.phone, farm?.country_code || 'KE') : '';
    const emergencyPhone = values.emergency_contact_phone
      ? toE164(values.emergency_contact_phone, farm?.country_code || 'KE') : '';
    setBusy(true);
    try {
      if (await hasDuplicateWorkerId(farm.id, values.id_number, savedWorker?.id)) {
        setErrors((current) => ({ ...current, id_number: 'That ID number is already used by a worker on this farm.' }));
        return;
      }
      setErrors((current) => ({ ...current, id_number: '' }));
      const payload = {
        full_name: values.full_name,
        phone,
        location: values.location,
        id_number: values.id_number,
        job_title: values.job_title,
        start_date: values.start_date,
        status: values.status,
        monthly_pay: values.monthly_pay,
        emergency_contact_name: values.emergency_contact_name,
        emergency_contact_phone: emergencyPhone,
        notes: values.notes,
        date_of_birth: values.age_mode === 'dob' ? values.date_of_birth : null,
        age_estimate: values.age_mode === 'estimate' ? Number(values.age_estimate) : null,
      };
      const saved = await saveWorker(farm.id, user.id, savedWorker?.id, payload, role === 'owner');
      setSavedWorker(saved);
      onPersisted(saved);
      if (await uploadPending(saved)) {
        await removeMarkedPhotos(saved);
        onSaved(saved);
      }
      else setError('Worker saved. An ID photo was not uploaded; retry below.');
    } catch (e) {
      if (e.committed && e.worker) {
        setSavedWorker(e.worker);
        onPersisted(e.worker);
      }
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const retryPhotos = async () => {
    if (!savedWorker) return;
    setBusy(true);
    try {
      if (await uploadPending(savedWorker)) {
        await removeMarkedPhotos(savedWorker);
        onSaved(savedWorker);
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return <div className="worker-sheet-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <aside className="worker-sheet" role="dialog" aria-modal="true" aria-labelledby="worker-sheet-title">
      <header className="worker-sheet-head">
        <div><h2 id="worker-sheet-title">{worker ? `Edit ${worker.full_name}` : 'Add worker'}</h2><p className="muted small">Worker details are private to farm owners and managers.</p></div>
        <button type="button" className="icon-btn" aria-label="Close sheet" onClick={onClose}><X size={20} /></button>
      </header>
      <form className="worker-form" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <Field label="Full name" htmlFor="worker-name" required error={errors.full_name}>
          <input id="worker-name" className={`input ${errors.full_name ? 'invalid' : ''}`} value={values.full_name} onChange={set('full_name')} autoComplete="name" required />
        </Field>
        <Field label="Age entry" htmlFor="worker-age-mode">
          <select id="worker-age-mode" className="input" value={values.age_mode} onChange={(event) => setValues((current) => ({ ...current, age_mode: event.target.value }))}>
            <option value="dob">Date of birth</option><option value="estimate">Age only</option>
          </select>
        </Field>
        {values.age_mode === 'dob' ? <Field label="Date of birth" htmlFor="worker-dob" required error={errors.age}>
          <input id="worker-dob" type="date" max={todayStr()} className={`input ${errors.age ? 'invalid' : ''}`} value={values.date_of_birth} onChange={set('date_of_birth')} />
          {age != null && <span className="hint">Age: {age} years</span>}
        </Field> : <Field label="Estimated age" htmlFor="worker-age" required error={errors.age}>
          <input id="worker-age" type="number" inputMode="numeric" min="14" max="100" step="1" className={`input ${errors.age ? 'invalid' : ''}`} value={values.age_estimate} onChange={set('age_estimate')} />
        </Field>}
        <Field label="Phone" htmlFor="worker-phone" error={errors.phone}>
          <input id="worker-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="+254 700 000 000" className={`input ${errors.phone ? 'invalid' : ''}`} value={values.phone} onChange={set('phone')} />
        </Field>
        <Field label="Location (area / village)" htmlFor="worker-location">
          <input id="worker-location" className="input" value={values.location} onChange={set('location')} />
        </Field>
        <Field label="ID number" htmlFor="worker-id-number" error={errors.id_number}>
          <input id="worker-id-number" className={`input ${errors.id_number ? 'invalid' : ''}`} autoComplete="off" value={values.id_number} onChange={set('id_number')} />
        </Field>
        <fieldset className="worker-photo-fields">
          <legend>ID photos</legend>
          {['front', 'back'].map((side) => <div className="worker-photo-slot" key={side}>
            <span className="label">{side === 'front' ? 'Front of ID' : 'Back of ID'}</span>
            {(previews[side] || (removedPhotos[side] ? '' : storedPreviews[side])) && <img className="worker-photo-preview" src={previews[side] || storedPreviews[side]} alt={`${side} ID photo preview`} referrerPolicy="no-referrer" />}
            {!previews[side] && !storedPreviews[side] && worker?.[`id_photo_${side}_path`] && !removedPhotos[side] && <span className="muted small">Photo on file</span>}
            <label className="btn btn-outline btn-sm">
              {previews[side] || (worker?.[`id_photo_${side}_path`] && !removedPhotos[side]) ? 'Replace' : 'Take or choose photo'}
              <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(event) => selectPhoto(side, event.target.files?.[0])} />
            </label>
            {(previews[side] || (worker?.[`id_photo_${side}_path`] && !removedPhotos[side])) && <button className="worker-remove-photo" type="button" onClick={() => {
              setPhotos((current) => ({ ...current, [side]: null }));
              if (worker?.[`id_photo_${side}_path`]) setRemovedPhotos((current) => ({ ...current, [side]: true }));
              setPreviews((current) => { if (current[side]) URL.revokeObjectURL(current[side]); return { ...current, [side]: '' }; });
            }}>Remove</button>}
            {progress[side] > 0 && <progress aria-label={`${side} photo upload progress`} />}
            {photoErrors[side] && <span className="error">{photoErrors[side]}</span>}
          </div>)}
        </fieldset>
        <div className="worker-form-grid">
          <Field label="Job title" htmlFor="worker-job">
            <select id="worker-job" className="input" value={values.job_title} onChange={set('job_title')}>
              <option value="">Choose job</option>{JOBS.map((job) => <option key={job} value={job}>{job}</option>)}
            </select>
          </Field>
          <Field label="Start date" htmlFor="worker-start">
              <input id="worker-start" className="input" type="date" value={values.start_date} onChange={set('start_date')} />
          </Field>
        </div>
        {role === 'owner' && <Field label="Monthly pay (optional)" htmlFor="worker-pay" error={errors.monthly_pay}>
          <input id="worker-pay" className="input" type="number" inputMode="decimal" min="0" step="0.01" value={values.monthly_pay} onChange={set('monthly_pay')} />
        </Field>}
        <div className="worker-form-grid">
          <Field label="Emergency contact name" htmlFor="worker-emergency-name">
            <input id="worker-emergency-name" className="input" value={values.emergency_contact_name} onChange={set('emergency_contact_name')} />
          </Field>
          <Field label="Emergency contact phone" htmlFor="worker-emergency-phone" error={errors.emergency_contact_phone}>
            <input id="worker-emergency-phone" className="input" type="tel" inputMode="tel" value={values.emergency_contact_phone} onChange={set('emergency_contact_phone')} />
          </Field>
        </div>
        <Field label="Notes" htmlFor="worker-notes">
          <textarea id="worker-notes" className="input" rows="3" maxLength="2000" value={values.notes} onChange={set('notes')} />
        </Field>
        <label className={`worker-consent ${errors.consent ? 'has-error' : ''}`}>
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>I confirm this person agreed to their details and ID being stored.</span>
          {errors.consent && <small className="error">{errors.consent}</small>}
        </label>
        <div className="worker-sheet-actions">
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : worker ? 'Save changes' : 'Save worker'}</button>
          {Object.values(photoErrors).some(Boolean) && savedWorker && <button type="button" className="btn btn-outline" onClick={retryPhotos} disabled={busy}>Retry photo upload</button>}
        </div>
      </form>
    </aside>
  </div>;
}
