import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api/client.ts';
import { EMPLOYMENT_KINDS, type EmployeeDetails, type Employment, type EmploymentKind } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { AbsencesAndBalances } from '../components/BalancesCard.tsx';
import { PersonExportButton } from '../components/DataCards.tsx';
import { EmployeeFacts, EmploymentText } from '../components/employees.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Flash, Loading, Notice, PageHeader, useFlash, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

export function EmployeePage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: employee, error: loadError, reload } = useLoader(() => api.get<EmployeeDetails>(`/api/employees/${id}`), [id]);
  const [error, setError] = useState<unknown>(null);

  // On the way from one person to another, the earlier one must not stay under the buttons of the next.
  if (!employee || String(employee.id) !== id) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  const isAdmin = employee.relation === 'admin';

  const act = async (fn: () => Promise<unknown>, then: () => unknown) => {
    setError(null);
    try {
      await fn();
      await then();
    } catch (err) {
      setError(err);
    }
  };
  const archive = () =>
    window.confirm(t('employee.confirmArchive', { name: employee.name })) && void act(() => api.post(`/api/employees/${id}/archive`), reload);
  const remove = () =>
    window.confirm(t('employee.confirmDelete', { name: employee.name })) && void act(() => api.delete(`/api/employees/${id}`), () => navigate('/employees'));

  return (
    <>
      <PageHeader
        title={employee.name}
        subtitle={employee.jobTitle}
        actions={
          <>
            {(isAdmin || employee.id === user?.employeeId) && <PersonExportButton employeeId={employee.id} onError={setError} />}
            {isAdmin && !employee.archived && (
              <button type="button" className="button" onClick={archive}>
                {t('employee.archive')}
              </button>
            )}
            {employee.archived && (
              <>
                <button type="button" className="button" onClick={() => void act(() => api.post(`/api/employees/${id}/restore`), reload)}>
                  {t('employee.restore')}
                </button>
                <button type="button" className="button button--danger-ghost" onClick={remove}>
                  {t('employee.delete')}
                </button>
              </>
            )}
            {employee.editable.length > 0 && (
              <Link to={`/employees/${id}/edit`} className="button button--primary">
                {t('common.edit')}
              </Link>
            )}
          </>
        }
      />
      {employee.archived && <Notice kind="warning">{t('employee.archivedNotice')}</Notice>}
      <ErrorNotice error={error ?? loadError} />
      <div className="settings-grid">
        <Card title={t('employee.details')}>
          <EmployeeFacts employee={employee} />
        </Card>
        {employee.relation !== 'colleague' && <AbsencesAndBalances key={employee.id} employeeId={employee.id} own={employee.id === user?.employeeId} />}
        {employee.employments && <EmploymentsCard employeeId={employee.id} employments={employee.employments} editable={isAdmin} reload={reload} />}
      </div>
    </>
  );
}

interface FormState {
  id: number | null;
  kind: EmploymentKind;
  startDate: string;
  endDate: string;
  weeklyHours: string;
}
const NEW: FormState = { id: null, kind: 'permanent', startDate: '', endDate: '', weeklyHours: '' };

function EmploymentsCard({ employeeId, employments, editable, reload }: { employeeId: number; employments: Employment[]; editable: boolean; reload: () => Promise<void> }) {
  const { t } = useI18n();
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();
  const errors = fieldErrors(error, t);
  const open = (f: FormState | null) => {
    setError(null);
    setForm(f);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const hours = form.weeklyHours.trim().replace(',', '.');
    const body = { kind: form.kind, startDate: form.startDate, endDate: form.endDate || null, weeklyHours: hours === '' ? null : Number(hours) };
    try {
      if (form.id === null) await api.post(`/api/employees/${employeeId}/employments`, body);
      else await api.put(`/api/employments/${form.id}`, body);
      open(null);
      setFlash(t('common.saved'));
      await reload();
    } catch (err) {
      setError(err);
    }
  };
  const remove = async (id: number) => {
    if (!window.confirm(t('employment.confirmDelete'))) return;
    open(null);
    try {
      await api.delete(`/api/employments/${id}`);
      await reload();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <Card
      title={t('employment.title')}
      actions={
        editable &&
        !form && (
          <button type="button" className="button button--small" onClick={() => open(NEW)}>
            {t('employment.add')}
          </button>
        )
      }
    >
      <Flash message={flash} />
      <ErrorNotice error={error} />
      {employments.length === 0 && <p className="muted">{t('employment.empty')}</p>}
      <ul className="compact-list">
        {employments.map((e) => (
          <li key={e.id}>
            <EmploymentText employment={e} />
            {editable && !form && (
              <span className="row-tools">
                <button
                  type="button"
                  className="button button--small"
                  onClick={() => open({ ...e, endDate: e.endDate ?? '', weeklyHours: e.weeklyHours === null ? '' : String(e.weeklyHours) })}
                >
                  {t('common.edit')}
                </button>
                <button type="button" className="button button--small button--danger-ghost" onClick={() => void remove(e.id)}>
                  {t('common.delete')}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {form && (
        <form onSubmit={save} noValidate aria-label={t(form.id === null ? 'employment.add' : 'employment.edit')}>
          <div className="form-grid">
            <Field label={t('employment.kind')}>
              {(p) => (
                <select {...p} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as EmploymentKind })}>
                  {EMPLOYMENT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`kind.${k}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t('employment.weeklyHours')} error={errors.weeklyHours} optional>
              {(p) => <input {...p} inputMode="decimal" value={form.weeklyHours} onChange={(e) => setForm({ ...form, weeklyHours: e.target.value })} />}
            </Field>
            <Field label={t('employment.startDate')} error={errors.startDate}>
              {(p) => <input {...p} type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />}
            </Field>
            <Field label={t('employment.endDate')} error={errors.endDate} optional={form.kind !== 'fixed_term'}>
              {(p) => <input {...p} type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />}
            </Field>
          </div>
          <div className="form-actions">
            <button type="button" className="button button--ghost" onClick={() => open(null)}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="button button--primary">
              {t('common.save')}
            </button>
          </div>
        </form>
      )}
    </Card>
  );
}
