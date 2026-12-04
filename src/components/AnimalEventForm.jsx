import { useState } from 'react';
import { Alert, Field } from './ui';
import { todayStr } from '../utils/dates';
import { recordAnimalEvent } from '../services/cowService';
import { ConfirmDialog } from './Modal';

const LABELS = {
  birth: 'Birth recorded', purchase: 'Purchase recorded', sale: 'Sale recorded',
  death: 'Death recorded', culled: 'Culling recorded', transfer_out: 'Transfer recorded',
};

export default function AnimalEventForm({ animals, initialType = 'sale', onSaved, onCancel }) {
  const [values, setValues] = useState({
    animal_id: '', event_type: initialType, event_date: todayStr(), amount: '',
    counterparty: '', cause: '', weight_kg: '', payment_status: 'unpaid', notes: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const set = (key) => (event) => setValues((current) => ({ ...current, [key]: event.target.value }));
  const requiresCause = ['death', 'culled'].includes(values.event_type);
  const destructive = ['sale', 'death', 'culled', 'transfer_out'].includes(values.event_type);

  const save = async () => {
    setError('');
    setBusy(true);
    try {
      await recordAnimalEvent({
        ...values,
        amount: values.amount || null,
        weight_kg: values.weight_kg || null,
        counterparty: values.counterparty.trim() || null,
        cause: values.cause.trim() || null,
        notes: values.notes.trim() || null,
      });
      onSaved(LABELS[values.event_type]);
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  };

  const submit = (event) => {
    event.preventDefault();
    setError('');
    if (!values.animal_id || !values.event_date || (requiresCause && !values.cause.trim())) {
      setError(requiresCause && !values.cause.trim() ? 'Add a reason for this event.' : 'Choose an animal and event date.');
      return;
    }
    if (values.amount !== '' && Number(values.amount) < 0) { setError('Amount cannot be negative.'); return; }
    if (destructive) setConfirming(true);
    else save();
  };

  return (
    <form onSubmit={submit} noValidate>
      {error && <Alert>{error}</Alert>}
      <div className="form-grid">
        <Field label="Event" htmlFor="event_type" required>
          <select id="event_type" className="input" value={values.event_type} onChange={set('event_type')}>
            <option value="birth">Birth</option><option value="purchase">Purchase</option><option value="sale">Sale</option>
            <option value="death">Death</option><option value="culled">Culled</option><option value="transfer_out">Transfer out</option>
          </select>
        </Field>
        <Field label="Animal" htmlFor="animal_id" required>
          <select id="animal_id" className="input" value={values.animal_id} onChange={set('animal_id')}>
            <option value="">Choose an animal</option>
            {animals
              .filter((animal) => !['sale', 'death', 'culled', 'transfer_out'].includes(values.event_type)
                || (animal.status === 'ACTIVE' && animal.lifecycle_status === 'active'))
              .map((animal) => <option key={animal.id} value={animal.id}>{animal.name} ({animal.ear_tag})</option>)}
          </select>
        </Field>
        <Field label="Event date" htmlFor="event_date" required>
          <input id="event_date" type="date" max={todayStr()} className="input" value={values.event_date} onChange={set('event_date')} />
        </Field>
        <Field label="Amount (KES)" htmlFor="amount">
          <input id="amount" type="number" min="0" step="0.01" inputMode="decimal" className="input" value={values.amount} onChange={set('amount')} />
        </Field>
        {values.event_type === 'sale' || values.event_type === 'purchase' ? (
          <Field label={values.event_type === 'sale' ? 'Buyer' : 'Seller'} htmlFor="counterparty">
            <input id="counterparty" className="input" value={values.counterparty} onChange={set('counterparty')} />
          </Field>
        ) : null}
        {values.event_type === 'sale' && (
          <Field label="Payment status" htmlFor="payment_status">
            <select id="payment_status" className="input" value={values.payment_status} onChange={set('payment_status')}>
              <option value="paid">Paid</option><option value="partial">Partial</option><option value="unpaid">Unpaid</option>
            </select>
          </Field>
        )}
        {requiresCause && (
          <Field label="Reason" htmlFor="cause" required className="full">
            <input id="cause" className="input" value={values.cause} onChange={set('cause')} />
          </Field>
        )}
        <Field label="Weight (kg)" htmlFor="weight_kg">
          <input id="weight_kg" type="number" min="0" step="0.1" inputMode="decimal" className="input" value={values.weight_kg} onChange={set('weight_kg')} />
        </Field>
        <Field label="Notes" htmlFor="event_notes" className="full">
          <textarea id="event_notes" className="input" value={values.notes} onChange={set('notes')} />
        </Field>
      </div>
      <div className="form-actions">
        <button type="button" className="btn btn-outline" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save event'}</button>
      </div>
      {confirming && <ConfirmDialog
        title={`${values.event_type === 'sale' ? 'Mark' : 'Record'} ${animals.find((animal) => animal.id === values.animal_id)?.name || 'this animal'} ${values.event_type === 'sale' ? 'as sold' : values.event_type === 'death' ? 'as dead' : values.event_type === 'transfer_out' ? 'as transferred' : 'as culled'}?`}
        message={`${animals.find((animal) => animal.id === values.animal_id)?.name || 'This animal'} will leave the active herd. This change can be undone for 24 hours.`}
        confirmLabel="Confirm movement" danger busy={busy} onConfirm={save} onCancel={() => setConfirming(false)} />}
    </form>
  );
}
