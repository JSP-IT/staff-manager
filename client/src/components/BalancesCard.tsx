import { useState, type FormEvent } from 'react';
import { api } from '../api/client.ts';
import type { AbsenceType, BalanceEntry, BalanceList } from '../api/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { AbsencesCard, useTypeName } from './absences.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Flash, useFlash, useLoader } from './ui.tsx';

/** A person's absences and leave balances. The balances are loaded again when the absences change. */
export function AbsencesAndBalances({ employeeId, own }: { employeeId: number; own: boolean }) {
  const [changes, setChanges] = useState(0);
  return (
    <>
      <AbsencesCard employeeId={employeeId} own={own} onChange={() => setChanges((n) => n + 1)} />
      <BalancesCard employeeId={employeeId} own={own} changes={changes} />
    </>
  );
}

function BalancesCard({ employeeId, own, changes }: { employeeId: number; own: boolean; changes: number }) {
  const { t, formatDate, formatDateTime } = useI18n();
  const { data, error, reload } = useLoader(async () => {
    const [list, types] = await Promise.all([api.get<BalanceList>(`/api/employees/${employeeId}/balances`), api.get<AbsenceType[]>('/api/absence-types')]);
    return { ...list, types };
  }, [employeeId, changes]);
  const typeName = useTypeName(data?.types ?? []);
  const [changing, setChanging] = useState(false);
  const [flash, setFlash] = useFlash();

  const text = (e: BalanceEntry) => {
    if (e.carried) return t('balance.carried');
    if (!e.startDate || !e.endDate) return e.note;
    const start = formatDate(e.startDate);
    const period = e.startDate === e.endDate ? start : t('employment.period', { start, end: formatDate(e.endDate) });
    return t(e.days < 0 ? 'balance.used' : 'balance.returned', { period });
  };

  // Nothing to tell when no type of absence has a balance.
  if (!error && !data?.items.length) return null;
  return (
    <Card
      title={t(own ? 'balance.own' : 'balance.title')}
      actions={
        data?.canChange &&
        !changing && (
          <button type="button" className="button button--small" onClick={() => setChanging(true)}>
            {t('balance.change')}
          </button>
        )
      }
    >
      <Flash message={flash} />
      <ErrorNotice error={error} />
      {data && changing && (
        <BalanceForm
          employeeId={employeeId}
          types={data.items.map((b) => ({ id: b.typeId, name: typeName(b.typeId) }))}
          onClose={async (saved) => {
            setChanging(false);
            if (!saved) return;
            setFlash(t('common.saved'));
            await reload();
          }}
        />
      )}
      <ul className="compact-list">
        {data?.items.map((b) => (
          <li key={b.typeId} className="balance">
            <span>
              <strong>{typeName(b.typeId)}</strong>
              {b.waiting > 0 && <span className="muted block small">{t('balance.waiting', { count: b.waiting })}</span>}
            </span>
            <span className={b.left < 0 ? 'balance__left balance__left--over' : 'balance__left'}>{t('balance.left', { count: b.left })}</span>
            {b.entries.length > 0 && (
              <details>
                <summary>{t('balance.entries')}</summary>
                <ul className="balance__entries">
                  {b.entries.map((e) => (
                    <li key={e.id}>
                      <span>
                        {text(e)}
                        <span className="muted block small">
                          {formatDateTime(e.createdAt)}
                          {e.createdByName && ` · ${e.createdByName}`}
                        </span>
                      </span>
                      <span className="balance__days">
                        {e.days > 0 && '+'}
                        {t('absence.days', { count: e.days })}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function BalanceForm({ employeeId, types, onClose }: { employeeId: number; types: { id: number; name: string }[]; onClose: (saved: boolean) => Promise<void> }) {
  const { t } = useI18n();
  const [form, setForm] = useState({ typeId: types[0]!.id, days: '', note: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(error, t);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // The minus sign of the Finnish number format is accepted too.
      const days = form.days.trim().replace(',', '.').replace('−', '-');
      await api.post(`/api/employees/${employeeId}/balances`, { ...form, days: Number(days) });
      await onClose(true);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} noValidate aria-label={t('balance.change')}>
      <ErrorNotice error={error} />
      <div className="form-grid">
        <Field label={t('absence.type')} error={errors.typeId}>
          {(p) => (
            <select {...p} value={form.typeId} onChange={(e) => setForm({ ...form, typeId: Number(e.target.value) })}>
              {types.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('balance.days')} hint={t('balance.daysHint')} error={errors.days}>
          {(p) => <input {...p} required maxLength={7} autoComplete="off" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} />}
        </Field>
      </div>
      <Field label={t('balance.note')} hint={t('balance.noteHint')} error={errors.note}>
        {(p) => <input {...p} required maxLength={200} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}
      </Field>
      <div className="form-actions">
        <button type="button" className="button button--ghost" onClick={() => void onClose(false)}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="button button--primary" disabled={busy}>
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}
