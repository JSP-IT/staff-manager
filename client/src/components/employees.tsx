import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Employee, Employment } from '../api/types.ts';
import { useI18n } from '../i18n/index.tsx';

/** The details of a person, without the ones that the viewer may not see. */
export function EmployeeFacts({ employee: e }: { employee: Employee }) {
  const { t } = useI18n();
  const facts: [string, ReactNode][] = [
    [t('field.jobTitle'), e.jobTitle],
    [t('field.teamId'), e.teamName],
    [t('field.supervisorId'), e.supervisorId && e.supervisorName && <Link to={`/employees/${e.supervisorId}`}>{e.supervisorName}</Link>],
    [t('field.workEmail'), e.workEmail && <a href={`mailto:${e.workEmail}`}>{e.workEmail}</a>],
    [t('field.workPhone'), e.workPhone && <a href={`tel:${e.workPhone.replace(/[^+\d]/g, '')}`}>{e.workPhone}</a>],
    ...('employeeNumber' in e ? [[t('field.employeeNumber'), e.employeeNumber] as [string, ReactNode]] : []),
  ];
  return (
    <dl className="facts">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || <span className="muted">–</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function EmploymentText({ employment: e }: { employment: Employment }) {
  const { t, locale, formatDate } = useI18n();
  const hours = e.weeklyHours?.toLocaleString(locale === 'fi' ? 'fi-FI' : 'en-GB');
  return (
    <span>
      <strong>{t(`kind.${e.kind}`)}</strong>
      <span className="muted block">
        {e.endDate ? t('employment.period', { start: formatDate(e.startDate), end: formatDate(e.endDate) }) : t('employment.since', { start: formatDate(e.startDate) })}
        {hours && ` · ${t('employment.hours', { hours })}`}
      </span>
    </span>
  );
}

export function EmployeeTable({ employees }: { employees: Employee[] }) {
  const { t } = useI18n();
  return (
    <table className="table table--responsive">
      <thead>
        <tr>
          <th scope="col">{t('field.name')}</th>
          <th scope="col">{t('field.teamId')}</th>
          <th scope="col">{t('field.supervisorId')}</th>
          <th scope="col">{t('employees.contact')}</th>
        </tr>
      </thead>
      <tbody>
        {employees.map((e) => (
          <tr key={e.id}>
            <td data-label={t('field.name')}>
              <span>
                <Link to={`/employees/${e.id}`} className="table__primary">
                  {e.name}
                </Link>
                {e.jobTitle && <span className="muted block small">{e.jobTitle}</span>}
              </span>
            </td>
            <td data-label={t('field.teamId')}>{e.teamName ?? '–'}</td>
            <td data-label={t('field.supervisorId')}>{e.supervisorName ?? '–'}</td>
            <td data-label={t('employees.contact')}>
              <span>
                {e.workPhone || (!e.workEmail && '–')}
                {e.workEmail && <span className="muted block small">{e.workEmail}</span>}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
