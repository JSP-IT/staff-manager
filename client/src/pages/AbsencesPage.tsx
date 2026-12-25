import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, qs } from '../api/client.ts';
import type { CalendarPerson, Team } from '../api/types.ts';
import { useAuth } from '../auth.tsx';
import { AbsencesAndBalances } from '../components/BalancesCard.tsx';
import { Card, ErrorNotice, Loading, Notice, PageHeader, useLoader } from '../components/ui.tsx';
import { useI18n } from '../i18n/index.tsx';

export function AbsencesPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={t('nav.absences')} />
      {user?.employeeId ? <AbsencesAndBalances employeeId={user.employeeId} own /> : <Notice>{t('home.notLinked')}</Notice>}
      <CalendarCard />
    </>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const monthOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
/** Moves a month YYYY-MM, on the first day so that no month is skipped. */
const moveMonth = (month: string, by: number) => monthOf(new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1));

function CalendarCard() {
  const { t, locale } = useI18n();
  const { isAdmin } = useAuth();
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [teamId, setTeamId] = useState('');
  const teams = useLoader(() => (isAdmin ? api.get<Team[]>('/api/teams') : Promise.resolve([])), [isAdmin]);
  const { data, error } = useLoader(async () => ({ month, people: await api.get<CalendarPerson[]>(`/api/calendar${qs({ month, teamId })}`) }), [month, teamId]);

  const tag = locale === 'fi' ? 'fi-FI' : 'en-GB';
  const format = (options: Intl.DateTimeFormatOptions, day: string) => new Intl.DateTimeFormat(tag, { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  const title = format({ month: 'long', year: 'numeric' }, `${month}-01`);
  const today = `${monthOf(new Date())}-${pad(new Date().getDate())}`;
  // The days of the month that the names came with, so that the two never disagree while the next month loads.
  const shown = data?.month ?? month;
  const days = Array.from({ length: new Date(Number(shown.slice(0, 4)), Number(shown.slice(5)), 0).getDate() }, (_, i) => `${shown}-${pad(i + 1)}`);
  const weekend = (day: string) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
  const dayClass = (day: string) => `${weekend(day) ? 'calendar__weekend' : ''} ${day === today ? 'calendar__today' : ''}`;

  // A phone shows a week or so at a time: begin a few days before today.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const day = box.current?.querySelector<HTMLElement>('thead .calendar__today');
    if (box.current && day) box.current.scrollLeft = day.offsetLeft - 140 - 3 * day.offsetWidth;
  }, [data]);

  return (
    <Card
      title={t('calendar.title')}
      className="table-card"
      actions={
        <div className="calendar__tools">
          {isAdmin && (
            <select aria-label={t('field.teamId')} value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">{t('employees.allTeams')}</option>
              {(teams.data ?? []).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="icon-button" aria-label={t('calendar.previous')} onClick={() => setMonth(moveMonth(month, -1))}>
            <ChevronLeft size={20} />
          </button>
          <span className="calendar__month" aria-live="polite">
            {title}
          </span>
          <button type="button" className="icon-button" aria-label={t('calendar.next')} onClick={() => setMonth(moveMonth(month, 1))}>
            <ChevronRight size={20} />
          </button>
        </div>
      }
    >
      <ErrorNotice error={error ?? teams.error} />
      {!data && !error && <Loading />}
      {data && data.people.length === 0 && <p className="muted calendar__empty">{t('calendar.empty')}</p>}
      {data && data.people.length > 0 && (
        <div ref={box} className="calendar" tabIndex={0} role="region" aria-label={title}>
          <table>
            <thead>
              <tr>
                <th scope="col" className="calendar__name">
                  {t('field.name')}
                </th>
                {days.map((day) => (
                  <th key={day} scope="col" className={dayClass(day)}>
                    <span aria-hidden="true">
                      <span className="block">{format({ weekday: 'narrow' }, day)}</span>
                      {Number(day.slice(8))}
                    </span>
                    <span className="visually-hidden">{format({ weekday: 'long', day: 'numeric', month: 'long' }, day)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={p.employeeId}>
                  <th scope="row" className="calendar__name">
                    <Link to={`/employees/${p.employeeId}`}>{p.name}</Link>
                  </th>
                  {days.map((day) => {
                    const away = p.days.some((d) => d.startDate <= day && day <= d.endDate);
                    return (
                      <td key={day} className={`${dayClass(day)} ${away ? 'calendar__away' : ''}`}>
                        {away && <span className="visually-hidden">{t('calendar.away')}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small calendar__legend">
        <span className="calendar__sample" aria-hidden="true" /> {t('calendar.legend')}
      </p>
    </Card>
  );
}
