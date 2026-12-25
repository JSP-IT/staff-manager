import { Download } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, download, qs } from '../api/client.ts';
import type { Retention, RetentionCounts } from '../api/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Flash, Loading, useFlash, useLoader } from './ui.tsx';

/** Files of the whole organisation, for administrators. */
export function ExportCard() {
  const { t } = useI18n();
  const year = new Date().getFullYear();
  const [period, setPeriod] = useState({ from: `${year}-01-01`, to: `${year}-12-31` });
  const [error, setError] = useState<unknown>(null);
  const errors = fieldErrors(error, t);
  const save = async (path: string) => {
    setError(null);
    try {
      await download(path);
    } catch (err) {
      setError(err);
    }
  };
  return (
    <Card title={t('export.title')}>
      <p className="muted small">{t('export.text')}</p>
      <ErrorNotice error={error} />
      <button type="button" className="button button--small" onClick={() => void save('/api/exports/people')}>
        <Download size={16} aria-hidden="true" /> {t('export.people')}
      </button>
      <form
        className="export-period"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save(`/api/exports/absences${qs(period)}`);
        }}
      >
        <div className="form-grid">
          <Field label={t('export.from')} error={errors.from}>
            {(p) => <input {...p} type="date" required value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} />}
          </Field>
          <Field label={t('export.to')} error={errors.to}>
            {(p) => <input {...p} type="date" required value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} />}
          </Field>
        </div>
        <button type="submit" className="button button--small">
          <Download size={16} aria-hidden="true" /> {t('export.absences')}
        </button>
      </form>
    </Card>
  );
}

/** Everything about one person as a file. */
export function PersonExportButton({ employeeId, onError, small }: { employeeId: number; onError: (err: unknown) => void; small?: boolean }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={small ? 'button button--small' : 'button'}
      title={t('export.personHint')}
      onClick={() => {
        onError(null);
        download(`/api/employees/${employeeId}/export`).catch(onError);
      }}
    >
      <Download size={16} aria-hidden="true" /> {t('export.person')}
    </button>
  );
}

const FIELDS = ['archivedYears', 'absenceYears', 'auditYears'] as const;

export function RetentionCard() {
  const { data, error, reload } = useLoader(() => api.get<Retention>('/api/retention'), []);
  const { t } = useI18n();
  return (
    <Card title={t('retention.title')}>
      <p className="muted small">{t('retention.text')}</p>
      <ErrorNotice error={error} />
      {!data && !error && <Loading />}
      {data && <RetentionForm saved={data} reload={reload} />}
    </Card>
  );
}

function RetentionForm({ saved, reload }: { saved: Retention; reload: () => Promise<void> }) {
  const { t } = useI18n();
  const [form, setForm] = useState(() => ({
    archivedYears: String(saved.archivedYears ?? ''),
    absenceYears: String(saved.absenceYears ?? ''),
    auditYears: String(saved.auditYears ?? ''),
  }));
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();
  const errors = fieldErrors(error, t);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    // Anything but a number is sent as an invalid one: an empty value would mean that nothing is deleted.
    const years = (text: string) => (text.trim() === '' ? null : /^\d+$/.test(text.trim()) ? Number(text) : -1);
    const body: Retention = { archivedYears: years(form.archivedYears), absenceYears: years(form.absenceYears), auditYears: years(form.auditYears) };
    try {
      const counts = await api.post<RetentionCounts>('/api/retention/preview', body);
      const nothing = counts.people + counts.absences + counts.auditEntries === 0;
      if (!nothing && !window.confirm(t('retention.confirm', { ...counts }))) return;
      await api.put('/api/retention', body);
      setFlash(t('common.saved'));
      await reload();
    } catch (err) {
      setError(err);
    }
  };
  return (
    <form onSubmit={save} noValidate>
      <ErrorNotice error={error} />
      {FIELDS.map((f) => (
        <Field key={f} label={t(`field.${f}`)} hint={t(`retention.${f}Hint`)} error={errors[f]} optional>
          {(p) => <input {...p} inputMode="numeric" autoComplete="off" maxLength={3} className="input--years" value={form[f]} onChange={(e) => setForm({ ...form, [f]: e.target.value })} />}
        </Field>
      ))}
      <div className="form-actions">
        <Flash message={flash} />
        <button type="submit" className="button button--primary">
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}
