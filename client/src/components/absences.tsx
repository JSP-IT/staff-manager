import { useState, type FormEvent } from 'react';
import { api } from '../api/client.ts';
import type { Absence, AbsenceList, AbsenceStatus, AbsenceType } from '../api/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Flash, Loading, useFlash, useLoader } from './ui.tsx';

const BADGE: Record<AbsenceStatus, string> = { pending: 'badge--waiting', approved: 'badge--completed', rejected: 'badge--rejected', cancelled: 'badge--cancelled' };

export function useTypeName(types: AbsenceType[]): (id: number) => string {
  const { locale } = useI18n();
  return (id) => {
    const type = types.find((x) => x.id === id);
    return (locale === 'fi' ? type?.nameFi : type?.nameEn) ?? '';
  };
}

/** "3 Feb 2027" or "3 Feb 2027 – 9 Feb 2027 (7 days)". */
export function AbsencePeriod({ absence: a }: { absence: Pick<Absence, 'startDate' | 'endDate'> }) {
  const { t, formatDate } = useI18n();
  if (a.startDate === a.endDate) return <>{formatDate(a.startDate)}</>;
  const count = Math.round((Date.parse(a.endDate) - Date.parse(a.startDate)) / 86_400_000) + 1;
  return (
    <>
      {t('employment.period', { start: formatDate(a.startDate), end: formatDate(a.endDate) })} ({t('absence.days', { count })})
    </>
  );
}

/**
 * A person's absences and adding one. `own`: the viewer asks for themselves. Otherwise a supervisor or an administrator
 * adds an absence that is approved at once.
 */
export function AbsencesCard({ employeeId, own, onChange }: { employeeId: number; own: boolean; onChange: () => void }) {
  const { t } = useI18n();
  const { data, error: loadError, reload } = useLoader(async () => {
    const [list, types] = await Promise.all([api.get<AbsenceList>(`/api/employees/${employeeId}/absences`), api.get<AbsenceType[]>('/api/absence-types')]);
    return { ...list, types };
  }, [employeeId]);
  const typeName = useTypeName(data?.types ?? []);
  const [adding, setAdding] = useState(false);
  const [cancelling, setCancelling] = useState<{ id: number; reason: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();

  const cancel = async (a: Absence, reason: string) => {
    setError(null);
    try {
      await api.post(`/api/absences/${a.id}/cancel`, { version: a.version, reason });
      setCancelling(null);
      setFlash(t('absence.cancelled'));
      onChange();
    } catch (err) {
      setError(err);
    }
    await reload();
  };

  return (
    <Card
      title={t(own ? 'absence.own' : 'absence.title')}
      actions={
        data?.canAdd &&
        !adding && (
          <button type="button" className={`button button--small ${own ? 'button--primary' : ''}`} onClick={() => setAdding(true)}>
            {t(own ? 'absence.request' : 'absence.add')}
          </button>
        )
      }
    >
      <Flash message={flash} />
      <ErrorNotice error={error ?? loadError} />
      {!data && !loadError && <Loading />}
      {data && adding && (
        <AbsenceForm
          employeeId={employeeId}
          own={own}
          types={data.types.filter((x) => x.active)}
          onClose={async (saved) => {
            setAdding(false);
            if (!saved) return;
            setFlash(t(own ? 'absence.sent' : 'common.saved'));
            onChange();
            await reload();
          }}
        />
      )}
      {data?.items.length === 0 && !adding && <p className="muted">{t('absence.empty')}</p>}
      <ul className="compact-list">
        {data?.items.map((a) => (
          <li key={a.id}>
            <span>
              <strong>{typeName(a.typeId)}</strong> <span className={`badge ${BADGE[a.status]}`}>{t(`absence.status.${a.status}`)}</span>
              <span className="block">
                <AbsencePeriod absence={a} />
              </span>
              {a.note && <span className="muted block small preserve-lines">{a.note}</span>}
              {a.reason && <span className="block small preserve-lines">{t('absence.reasonGiven', { reason: a.reason })}</span>}
              {a.decidedByName && a.status !== 'cancelled' && <span className="muted block small">{t('absence.decidedBy', { name: a.decidedByName })}</span>}
            </span>
            {a.actions.includes('cancel') &&
              (cancelling?.id === a.id ? (
                <form
                  className="inline-form inline-form--wrap"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void cancel(a, cancelling.reason);
                  }}
                >
                  <Field label={t('absence.reason')} hint={t('absence.noHealth')}>
                    {(p) => <input {...p} required maxLength={500} value={cancelling.reason} onChange={(e) => setCancelling({ id: a.id, reason: e.target.value })} />}
                  </Field>
                  <button type="submit" className="button button--small button--danger-ghost">
                    {t('absence.cancel')}
                  </button>
                  <button type="button" className="button button--small button--ghost" onClick={() => setCancelling(null)}>
                    {t('common.close')}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  className="button button--small"
                  onClick={() => (own ? window.confirm(t('absence.confirmCancel')) && void cancel(a, '') : setCancelling({ id: a.id, reason: '' }))}
                >
                  {t('absence.cancel')}
                </button>
              ))}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function AbsenceForm({ employeeId, own, types, onClose }: { employeeId: number; own: boolean; types: AbsenceType[]; onClose: (saved: boolean) => Promise<void> }) {
  const { t } = useI18n();
  const typeName = useTypeName(types);
  const [form, setForm] = useState({ typeId: types[0]?.id ?? 0, startDate: '', endDate: '', note: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(error, t);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // One day needs no end date.
      await api.post(`/api/employees/${employeeId}/absences`, { ...form, endDate: form.endDate || form.startDate });
      await onClose(true);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} noValidate aria-label={t(own ? 'absence.request' : 'absence.add')}>
      <ErrorNotice error={error} />
      <div className="form-grid">
        <Field label={t('absence.startDate')} error={errors.startDate}>
          {(p) => <input {...p} type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />}
        </Field>
        <Field label={t('absence.endDate')} hint={t('absence.endDateHint')} error={errors.startDate ? undefined : errors.endDate} optional>
          {(p) => <input {...p} type="date" min={form.startDate} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />}
        </Field>
        <Field label={t('absence.type')} error={errors.typeId}>
          {(p) => (
            <select {...p} value={form.typeId} onChange={(e) => setForm({ ...form, typeId: Number(e.target.value) })}>
              {types.map((x) => (
                <option key={x.id} value={x.id}>
                  {typeName(x.id)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t('absence.note')} hint={t('absence.noHealth')} error={errors.note} optional>
          {(p) => <textarea {...p} rows={2} maxLength={500} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}
        </Field>
      </div>
      <div className="form-actions">
        <button type="button" className="button button--ghost" onClick={() => void onClose(false)}>
          {t('common.cancel')}
        </button>
        <button type="submit" className="button button--primary" disabled={busy}>
          {t(own ? 'absence.send' : 'common.save')}
        </button>
      </div>
    </form>
  );
}
