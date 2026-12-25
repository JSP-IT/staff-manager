// What JSP-IT Business Suite shows about a person's work here: numbers, the day, the agenda and notifications. The
// type of an absence and what people have written about it are never in them, not even in the person's own.
import type { SessionUser } from '../auth/sessions.ts';
import type { Lang } from '../auth/sso-messages.ts';
import { addDays, rfc3339, startOfDay } from '../dates.ts';
import type { AppContext } from '../http.ts';
import { decidesAbsences, hasRole, relationTo } from '../policy.ts';
import type { AbsenceService } from '../services/absences.ts';

export const MAX_FEED = 50;
export const MAX_AGENDA = 500;
export const MAX_NOTIFICATIONS = 100;
/** A notification about an employment that ends comes this many days before. */
const ENDING_DAYS = 30;

const TEXT = {
  fi: {
    toDecide: 'Hyväksyntää odottavat poissaolot',
    ownWaiting: 'Omat hakemukset odottavat',
    away: 'Poissa tänään',
    youAreAway: 'Olet poissa',
    isAway: '{name} on poissa',
    asked: '{name} hakee poissaoloa',
    approved: 'Poissaolosi hyväksyttiin',
    rejected: 'Poissaolosi hylättiin',
    cancelled: 'Poissaolosi peruttiin',
    ends: 'Työsuhde päättyy: {name}',
    kindDecide: 'Poissaolot, jotka odottavat päätöstäsi',
    kindDecided: 'Päätökset poissaoloistasi',
    kindEnding: 'Päättyvät työsuhteet',
  },
  en: {
    toDecide: 'Absences to approve',
    ownWaiting: 'Own requests waiting',
    away: 'Away today',
    youAreAway: 'You are away',
    isAway: '{name} is away',
    asked: '{name} asks for an absence',
    approved: 'Your absence was approved',
    rejected: 'Your absence was refused',
    cancelled: 'Your absence was cancelled',
    ends: 'Employment ends: {name}',
    kindDecide: 'Absences that wait for your decision',
    kindDecided: 'Decisions on your absences',
    kindEnding: 'Employments that end',
  },
};

type Tone = 'neutral' | 'good' | 'warning' | 'danger';

export interface SummaryItem {
  id: string;
  label: string;
  value: number;
  tone: Tone;
  url: string;
}

export interface FeedItem {
  id: string;
  kind: 'agenda' | 'activity';
  time: string;
  allDay: boolean;
  title: string;
  detail: string;
  tone: Tone;
  url: string;
}

export interface NotificationItem {
  id: string;
  kind: string;
  severity: 'info' | 'warning';
  title: string;
  detail: string;
  time: string;
  url: string;
}

interface Period {
  id: number;
  startDate: string;
  endDate: string;
}
type Person = { employeeId: number; name: string; supervisorId: number | null };

export class SuiteItems {
  private readonly ctx: AppContext;
  private readonly absences: AbsenceService;

  constructor(ctx: AppContext, absences: AbsenceService) {
    this.ctx = ctx;
    this.absences = absences;
  }

  /** The language of the texts is the one of the request, which is in `viewer`. */
  async summary(viewer: SessionUser): Promise<SummaryItem[]> {
    const t = TEXT[viewer.locale];
    const today = this.ctx.today();
    const items: SummaryItem[] = [];
    if (hasRole(viewer.role, 'supervisor')) {
      const waiting = (await this.absences.pending(viewer)).length;
      items.push({ id: 'absences_to_decide', label: t.toDecide, value: waiting, tone: waiting > 0 ? 'warning' : 'neutral', url: this.url('/approvals') });
    }
    if (viewer.employeeId !== null) {
      const { rows } = await this.ctx.db.query<{ count: number }>("SELECT count(*) AS count FROM absences WHERE employee_id = $1 AND status = 'pending'", [viewer.employeeId]);
      items.push({ id: 'own_requests', label: t.ownWaiting, value: rows[0]!.count, tone: 'neutral', url: this.url('/absences') });
    }
    // The same people as in the calendar of the application.
    const calendar = await this.absences.calendar(viewer, today.slice(0, 7));
    const away = calendar.filter((p) => p.days.some((d) => d.startDate <= today && d.endDate >= today)).length;
    items.push({ id: 'away_today', label: t.away, value: away, tone: 'neutral', url: this.url('/absences') });
    return items;
  }

  /**
   * One item for each day: the person's own approved absences and those of their reports, and the last days of
   * employments that they look after.
   */
  async agenda(viewer: SessionUser, from: string, to: string, timeZone: string, max = MAX_AGENDA): Promise<FeedItem[]> {
    const t = TEXT[viewer.locale];
    const { rows } = await this.ctx.db.query<Period & Person>(
      `SELECT a.id, a.start_date AS "startDate", a.end_date AS "endDate", e.id AS "employeeId", e.name, e.supervisor_id AS "supervisorId"
         FROM absences a JOIN employees e ON e.id = a.employee_id AND e.archived_at IS NULL
        WHERE a.status = 'approved' AND a.start_date <= $2 AND a.end_date >= $1 AND (e.id = $3 OR e.supervisor_id = $3)
        ORDER BY a.id`,
      [from, to, viewer.employeeId],
    );
    const items: { day: string; item: FeedItem }[] = [];
    const add = (day: string, item: Pick<FeedItem, 'id' | 'title' | 'detail' | 'tone' | 'url'>) =>
      items.push({ day, item: { kind: 'agenda', time: rfc3339(startOfDay(day, timeZone), timeZone), allDay: true, ...item } });
    for (const a of rows) {
      const own = a.employeeId === viewer.employeeId;
      // Someone who has lost the role of a supervisor is a colleague.
      if (!own && !decidesAbsences(viewer, { id: a.employeeId, supervisorId: a.supervisorId })) continue;
      for (let day = a.startDate > from ? a.startDate : from; day <= to && day <= a.endDate; day = addDays(day, 1)) {
        add(day, {
          id: `absence:${a.id}:${day}`,
          title: own ? t.youAreAway : limit(fill(t.isAway, a.name)),
          detail: period(a, viewer.locale),
          tone: 'neutral',
          url: this.url(own ? '/absences' : `/employees/${a.employeeId}`),
        });
      }
    }
    for (const e of await this.endings(viewer, from, to)) {
      add(e.endDate, {
        id: `employment_end:${e.id}`,
        title: limit(fill(t.ends, e.name)),
        detail: formatDate(e.endDate, viewer.locale),
        tone: e.endDate === this.ctx.today() ? 'warning' : 'neutral',
        url: this.url(`/employees/${e.employeeId}`),
      });
    }
    return items
      .sort((a, b) => a.day.localeCompare(b.day) || a.item.id.localeCompare(b.item.id))
      .slice(0, max)
      .map((i) => i.item);
  }

  /** The agenda of a day, and what others did on it: requests for the person to decide, and decisions on their own. */
  async feed(viewer: SessionUser, date: string, timeZone: string): Promise<FeedItem[]> {
    const t = TEXT[viewer.locale];
    const agenda = await this.agenda(viewer, date, date, timeZone, MAX_FEED);
    const end = startOfDay(addDays(date, 1), timeZone);
    const now = this.ctx.now();
    const { decided, requests } = await this.events(viewer, startOfDay(date, timeZone), end > now ? now : new Date(end.getTime() - 1));
    const activity = [
      ...decided.map((a) => ({
        at: a.at,
        id: `decision:${a.id}`,
        title: t[a.status],
        detail: period(a, viewer.locale),
        tone: a.status === 'approved' ? ('good' as const) : ('warning' as const),
        url: this.url('/absences'),
      })),
      ...requests.map((a) => ({
        at: a.at,
        id: `request:${a.id}`,
        title: limit(fill(t.asked, a.name)),
        detail: period(a, viewer.locale),
        tone: 'warning' as const,
        url: this.url('/approvals'),
      })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
    return [...agenda, ...activity.map(({ at, ...item }) => ({ kind: 'activity' as const, time: rfc3339(at, timeZone), allDay: false, ...item }))].slice(0, MAX_FEED);
  }

  kinds(viewer: SessionUser): { id: string; label: string }[] {
    const t = TEXT[viewer.locale];
    const decided = { id: 'absence_decided', label: t.kindDecided };
    if (!hasRole(viewer.role, 'supervisor')) return [decided];
    return [{ id: 'absence_to_decide', label: t.kindDecide }, decided, { id: 'employment_ending', label: t.kindEnding }];
  }

  /** Newest first. A request that someone decides goes away, and an absence with a new decision has a later time. */
  async notifications(viewer: SessionUser, since: Date): Promise<NotificationItem[]> {
    const t = TEXT[viewer.locale];
    const zone = this.ctx.config.timeZone;
    const now = this.ctx.now();
    const { decided, requests } = await this.events(viewer, since, now);
    const found: (Omit<NotificationItem, 'time'> & { at: Date })[] = [
      ...requests.map((a) => ({
        at: a.at,
        id: `request:${a.id}`,
        kind: 'absence_to_decide',
        severity: 'warning' as const,
        title: limit(fill(t.asked, a.name)),
        detail: period(a, viewer.locale),
        url: this.url('/approvals'),
      })),
      ...decided.map((a) => ({
        at: a.at,
        id: `decision:${a.id}`,
        kind: 'absence_decided',
        severity: a.status === 'approved' ? ('info' as const) : ('warning' as const),
        title: t[a.status],
        detail: period(a, viewer.locale),
        url: this.url('/absences'),
      })),
    ];
    const today = this.ctx.today();
    for (const e of await this.endings(viewer, today, addDays(today, ENDING_DAYS))) {
      const due = startOfDay(addDays(e.endDate, -ENDING_DAYS), zone);
      // An end date that was set later than that is news from the moment it was set.
      const at = e.updatedAt > due ? e.updatedAt : due;
      if (at < since || at > now) continue;
      found.push({
        at,
        id: `employment_end:${e.id}`,
        kind: 'employment_ending',
        severity: 'warning',
        title: limit(fill(t.ends, e.name)),
        detail: formatDate(e.endDate, viewer.locale),
        url: this.url(`/employees/${e.employeeId}`),
      });
    }
    return found
      .sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id))
      .slice(0, MAX_NOTIFICATIONS)
      .map(({ at, ...item }) => ({ ...item, time: rfc3339(at, zone) }));
  }

  /** Decisions of others on the person's own absences, and open requests that wait for the person, from a time range. */
  private async events(viewer: SessionUser, from: Date, to: Date) {
    const { rows } = await this.ctx.db.query<Period & { status: 'approved' | 'rejected' | 'cancelled'; at: Date }>(
      `SELECT id, start_date AS "startDate", end_date AS "endDate", status, decided_at AS at
         FROM absences
        WHERE employee_id = $1 AND status <> 'pending' AND decided_by IS DISTINCT FROM $2 AND decided_at BETWEEN $3 AND $4
        ORDER BY decided_at DESC, id LIMIT $5`,
      [viewer.employeeId, viewer.userId, from, to, MAX_NOTIFICATIONS],
    );
    const requests = hasRole(viewer.role, 'supervisor')
      ? (await this.absences.pending(viewer))
          .filter((a) => a.createdAt >= from && a.createdAt <= to)
          .map((a) => ({ id: a.id, startDate: a.startDate, endDate: a.endDate, name: a.employeeName, at: a.createdAt }))
      : [];
    return { decided: rows, requests };
  }

  /** Employments that end in a period without a new one after them, of the people whose employments the viewer looks after. */
  private async endings(viewer: SessionUser, from: string, to: string) {
    const { rows } = await this.ctx.db.query<Person & { id: number; endDate: string; updatedAt: Date }>(
      `SELECT m.id, m.end_date AS "endDate", m.updated_at AS "updatedAt", e.id AS "employeeId", e.name, e.supervisor_id AS "supervisorId"
         FROM employments m JOIN employees e ON e.id = m.employee_id AND e.archived_at IS NULL
        WHERE m.end_date BETWEEN $1 AND $2 AND NOT EXISTS (SELECT 1 FROM employments n WHERE n.employee_id = m.employee_id AND n.start_date > m.end_date)
        ORDER BY m.end_date, m.id`,
      [from, to],
    );
    return rows.filter((e) => ['admin', 'supervisor'].includes(relationTo(viewer, { id: e.employeeId, supervisorId: e.supervisorId })));
  }

  private url(path: string): string {
    return `${this.ctx.config.publicUrl}${path}`;
  }
}

/** A function as the replacement, because `$&` in a name would mean something else. */
const fill = (text: string, name: string) => text.replace('{name}', () => name);
const limit = (text: string) => (text.length <= 160 ? text : `${text.slice(0, 159).trimEnd()}…`);

const FORMATS: Record<Lang, Intl.DateTimeFormat> = {
  fi: new Intl.DateTimeFormat('fi-FI', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }),
  en: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
};
const formatDate = (date: string, lang: Lang) => FORMATS[lang].format(new Date(`${date}T00:00:00Z`));
const period = (p: { startDate: string; endDate: string }, lang: Lang) =>
  p.startDate === p.endDate ? formatDate(p.startDate, lang) : `${formatDate(p.startDate, lang)} – ${formatDate(p.endDate, lang)}`;
