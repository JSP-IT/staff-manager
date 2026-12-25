import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client.ts';
import type { AbsenceType, PendingAbsence } from '../api/types.ts';
import { AbsencePeriod, useTypeName } from '../components/absences.tsx';
import { Card, EmptyState, ErrorNotice, Field, fieldErrors, Flash, Loading, PageHeader, useFlash, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

export function ApprovalsPage() {
  const { t } = useI18n();
  const { data, error: loadError, reload } = useLoader(async () => {
    const [items, types] = await Promise.all([api.get<PendingAbsence[]>('/api/absences/pending'), api.get<AbsenceType[]>('/api/absence-types')]);
    return { items, types };
  }, []);
  const typeName = useTypeName(data?.types ?? []);
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();

  /** Tells whether the decision was saved. The list is loaded again in any case, because it may be out of date. */
  const decide = async (a: PendingAbsence, decision: 'approve' | 'reject', reason = '') => {
    setError(null);
    try {
      await api.post(`/api/absences/${a.id}/decision`, { decision, reason, version: a.version });
      setFlash(t(decision === 'approve' ? 'approvals.approved' : 'approvals.rejected', { name: a.employeeName }));
    } catch (err) {
      setError(err);
      // A missing reason is shown next to its field, and the form stays open.
      if (fieldErrors(err, t).reason) return;
    }
    await reload();
  };

  if (!data) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  return (
    <>
      <PageHeader title={t('approvals.title')} subtitle={t('approvals.subtitle')} />
      <Flash message={flash} />
      <ErrorNotice error={error ?? loadError} />
      {data.items.length === 0 && (
        <Card>
          <EmptyState>{t('approvals.empty')}</EmptyState>
        </Card>
      )}
      {data.items.map((a) => (
        <Request key={a.id} absence={a} typeName={typeName(a.typeId)} reasonError={fieldErrors(error, t).reason} decide={decide} />
      ))}
    </>
  );
}

interface RequestProps {
  absence: PendingAbsence;
  typeName: string;
  reasonError: string | undefined;
  decide: (a: PendingAbsence, decision: 'approve' | 'reject', reason?: string) => Promise<void>;
}

function Request({ absence: a, typeName, reasonError, decide }: RequestProps) {
  const { t, formatDateTime } = useI18n();
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (decision: 'approve' | 'reject') => {
    setBusy(true);
    await decide(a, decision, reason ?? '');
    setBusy(false);
  };
  return (
    <Card title={<Link to={`/employees/${a.employeeId}`}>{a.employeeName}</Link>}>
      <p>
        <strong>{typeName}</strong>
        <span className="block">
          <AbsencePeriod absence={a} />
        </span>
        {a.note && <span className="block preserve-lines">{a.note}</span>}
        {a.balance && (
          <span className={a.balance.left < 0 ? 'block balance__left--over' : 'block'}>
            {t('approvals.uses', { count: a.balance.uses })} {t('approvals.left', { count: a.balance.left })}
          </span>
        )}
        <span className="muted block small">
          {t('approvals.asked', { at: formatDateTime(a.createdAt) })}
          {a.supervisorName && ` · ${t('field.supervisorId')}: ${a.supervisorName}`}
        </span>
        {a.othersAway.length > 0 && <span className="block small">{t('approvals.othersAway', { names: a.othersAway.join(', ') })}</span>}
      </p>
      {reason === null ? (
        <div className="form-actions">
          <button type="button" className="button" disabled={busy} onClick={() => setReason('')} aria-label={`${t('approvals.reject')}: ${a.employeeName}`}>
            {t('approvals.reject')}
          </button>
          <button type="button" className="button button--primary" disabled={busy} onClick={() => void act('approve')} aria-label={`${t('approvals.approve')}: ${a.employeeName}`}>
            {t('approvals.approve')}
          </button>
        </div>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void act('reject');
          }}
        >
          <Field label={t('absence.reason')} hint={t('approvals.reasonHint')} error={reasonError}>
            {(p) => <textarea {...p} rows={2} required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </Field>
          <div className="form-actions">
            <button type="button" className="button button--ghost" onClick={() => setReason(null)}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="button button--danger-ghost" disabled={busy}>
              {t('approvals.reject')}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}
