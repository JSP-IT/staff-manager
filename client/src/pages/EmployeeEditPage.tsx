import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api/client.ts';
import type { Account, Employee, EmployeeDetails, EmployeeField, Team } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Loading, PageHeader, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

const TEXTS = ['name', 'jobTitle', 'employeeNumber', 'workEmail', 'workPhone'] as const;
const LINKS = ['teamId', 'supervisorId', 'userId'] as const;
const ALL: readonly EmployeeField[] = [...TEXTS, ...LINKS];
const INPUT_TYPE = { workEmail: 'email', workPhone: 'tel' } as Partial<Record<EmployeeField, string>>;

type Form = Record<EmployeeField, string>;
const EMPTY = Object.fromEntries(ALL.map((f) => [f, ''])) as Form;
const formOf = (e: Employee) => Object.fromEntries(ALL.map((f) => [f, String(e[f] ?? '')])) as Form;

interface Data {
  employee: EmployeeDetails | null;
  teams: Team[];
  people: Employee[];
  accounts: Account[];
}

/** Adds a person, or changes the fields that the viewer may change: administrators all, others their work phone. */
export function EmployeeEditPage() {
  const { isAdmin } = useAuth();
  const { id } = useParams();
  const { data, error: loadError } = useLoader(async () => {
    const [employee, teams, people, accounts] = await Promise.all([
      id ? api.get<EmployeeDetails>(`/api/employees/${id}`) : null,
      isAdmin ? api.get<Team[]>('/api/teams') : [],
      isAdmin ? api.get<Employee[]>('/api/employees') : [],
      isAdmin ? api.get<Account[]>('/api/users') : [],
    ]);
    return { employee, teams, people, accounts };
  }, [id, isAdmin]);
  if (!data || (id && String(data.employee?.id) !== id)) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  return <EmployeeForm key={id ?? 'new'} {...data} />;
}

function EmployeeForm({ employee, teams, people, accounts }: Data) {
  const { t } = useI18n();
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const before = employee ? formOf(employee) : EMPTY;
  const [form, setForm] = useState<Form>(before);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(error, t);
  const editable = employee ? employee.editable : ALL;
  const back = employee ? `/employees/${employee.id}` : '/employees';
  if (editable.length === 0) return <ErrorNotice error={new Error()} />;

  const options: Record<(typeof LINKS)[number], { value: number; label: string }[]> = {
    teamId: teams.map((x) => ({ value: x.id, label: x.name })),
    supervisorId: people.filter((x) => x.id !== employee?.id).map((x) => ({ value: x.id, label: x.name })),
    userId: accounts.filter((x) => x.employeeId === null || x.employeeId === employee?.id).map((x) => ({ value: x.id, label: `${x.name} (${x.email})` })),
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const valueOf = (f: EmployeeField) => ((LINKS as readonly string[]).includes(f) ? (form[f] ? Number(form[f]) : null) : form[f]);
    // Only what changed, so that saving never undoes something that this form did not touch.
    const body = Object.fromEntries(editable.filter((f) => form[f] !== before[f]).map((f) => [f, valueOf(f)]));
    try {
      const saved = employee
        ? await api.patch<{ id: number }>(`/api/employees/${employee.id}`, { ...body, version: employee.version })
        : await api.post<{ id: number }>('/api/employees', { name: form.name, ...body });
      // The administrator's own account may have been linked to the person.
      if ('userId' in body) await refresh();
      await navigate(`/employees/${saved.id}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={employee ? t('employee.edit', { name: employee.name }) : t('employees.add')} />
      <ErrorNotice error={error} />
      <Card>
        <form onSubmit={save} noValidate>
          <div className="form-grid">
            {TEXTS.filter((f) => editable.includes(f)).map((f) => (
              <Field key={f} label={t(`field.${f}`)} error={errors[f]} optional={f !== 'name'}>
                {(p) => (
                  <input {...p} type={INPUT_TYPE[f] ?? 'text'} autoComplete="off" required={f === 'name'} value={form[f]} onChange={(e) => setForm({ ...form, [f]: e.target.value })} />
                )}
              </Field>
            ))}
            {LINKS.filter((f) => editable.includes(f)).map((f) => (
              <Field key={f} label={t(`field.${f}`)} hint={f === 'teamId' ? undefined : t(`field.${f}.hint`)} error={errors[f]} optional>
                {(p) => (
                  <select {...p} value={form[f]} onChange={(e) => setForm({ ...form, [f]: e.target.value })}>
                    <option value="">{t('common.none')}</option>
                    {options[f].map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ))}
          </div>
          <div className="form-actions">
            <Link to={back} className="button button--ghost">
              {t('common.cancel')}
            </Link>
            <button type="submit" className="button button--primary" disabled={busy}>
              {busy ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </form>
      </Card>
    </>
  );
}
