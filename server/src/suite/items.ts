// What Business Suite shows about a person's work here: numbers, the day, the agenda and notifications. The
// type of an absence and what people have written about it are never in them, not even in the person's own.
import type { SessionUser } from '../auth/sessions.ts';
import type { Lang } from '../auth/sso-messages.ts';
import { addDays, rfc3339, startOfDay, todayIn } from '../dates.ts';
import type { AppContext } from '../http.ts';
import { decidesAbsences, hasRole, relationTo, type VisibleEmployee } from '../policy.ts';
import type { AbsenceService, PersonAway } from '../services/absences.ts';
import type { Newcomer } from '../services/employees.ts';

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
    youAsked: 'Poissaolohakemuksesi odottaa päätöstä',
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
    youAsked: 'Your absence request waits for a decision',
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
  /** The person's own, or something that waits for them. */
  mine: boolean;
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

interface PersonItem {
  id: string;
  name: string;
  email: string;
  team: string;
  /** Only `false` is given, for a person who has left. */
  active?: false;
  url: string;
}
interface Period {
  id: number;
  startDate: string;
  endDate: string;
}
type TimedItem = { at: Date; item: FeedItem };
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
      const waiting = (await this.toDecide(viewer)).length;
      items.push({ id: 'absences_to_decide', label: t.toDecide, value: waiting, tone: waiting > 0 ? 'warning' : 'neutral', url: this.url('/approvals') });
    }
    if (viewer.employeeId !== null) {
      const own = (await this.absences.ownPending(viewer)).length;
      items.push({ id: 'own_requests', label: t.ownWaiting, value: own, tone: 'neutral', url: this.url('/absences') });
    }
    // The same people as in the calendar of the application.
    const away = (await this.absences.away(viewer, today, today)).length;
    items.push({ id: 'away_today', label: t.away, value: away, tone: 'neutral', url: this.url('/absences') });
    return items;
  }

  /**
   * The person's own approved absences and those of their reports, one item for each day, and the last days of
   * employments that they look after. With `all`, everything that the application counts for the person: the absences of
   * everyone in their calendar, the requests that wait for their decision and their own requests.
   */
  async agenda(viewer: SessionUser, from: string, to: string, timeZone: string, all: boolean): Promise<FeedItem[]> {
    return this.nearest(await this.days(viewer, from, to, timeZone, all), MAX_AGENDA);
  }

  /** The days away of one person, linked to the page where the viewer sees them. */
  daysAway({ employeeId, relation, days }: PersonAway) {
    // A colleague's page does not show absences: the calendar does.
    const url = this.url(relation === 'self' || relation === 'colleague' ? '/absences' : `/employees/${employeeId}`);
    return days.map(({ id, startDate, endDate }) => ({ id: `absence:${id}`, from: startDate, to: endDate, url }));
  }

  /** Everything on a day, and the decisions that others made on it on the person's own absences. */
  async feed(viewer: SessionUser, date: string, timeZone: string): Promise<FeedItem[]> {
    const t = TEXT[viewer.locale];
    const end = startOfDay(addDays(date, 1), timeZone);
    const now = this.ctx.now();
    const decided = (await this.decisions(viewer, startOfDay(date, timeZone), end > now ? now : new Date(end.getTime() - 1))).map((a) => ({
      at: a.at,
      item: {
        id: `decision:${a.id}`,
        kind: 'activity' as const,
        time: rfc3339(a.at, timeZone),
        allDay: false,
        title: t[a.status],
        detail: period(a, viewer.locale),
        tone: a.status === 'approved' ? ('good' as const) : ('warning' as const),
        url: this.url('/absences'),
        mine: true,
      },
    }));
    return this.nearest([...(await this.days(viewer, date, date, timeZone, true)), ...decided], MAX_FEED);
  }

  private async days(viewer: SessionUser, from: string, to: string, timeZone: string, all: boolean): Promise<TimedItem[]> {
    const t = TEXT[viewer.locale];
    const items: TimedItem[] = [];
    const add = (day: string, item: Pick<FeedItem, 'id' | 'title' | 'detail' | 'tone' | 'url' | 'mine'>) => {
      const at = startOfDay(day, timeZone);
      items.push({ at, item: { kind: 'agenda', time: rfc3339(at, timeZone), allDay: true, ...item } });
    };
    for (const a of await this.absences.away(viewer, from, to)) {
      const mine = a.employeeId === viewer.employeeId;
      // Someone who has lost the role of a supervisor is a colleague.
      const report = !mine && a.supervisorId !== null && a.supervisorId === viewer.employeeId && decidesAbsences(viewer, { id: a.employeeId, supervisorId: a.supervisorId });
      if (!all && !mine && !report) continue;
      const colleague = relationTo(viewer, { id: a.employeeId, supervisorId: a.supervisorId }) === 'colleague';
      for (let day = a.startDate > from ? a.startDate : from; day <= to && day <= a.endDate; day = addDays(day, 1)) {
        add(day, {
          id: `absence:${a.id}:${day}`,
          title: mine ? t.youAreAway : limit(fill(t.isAway, a.name)),
          detail: period(a, viewer.locale),
          tone: 'neutral',
          url: this.url(mine || colleague ? '/absences' : `/employees/${a.employeeId}`),
          mine,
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
        mine: viewer.employeeId !== null && [e.employeeId, e.supervisorId].includes(viewer.employeeId),
      });
    }
    if (!all) return items;
    // A request has no due date, so it waits on the day it came.
    const wait = (a: Period & { createdAt: Date }, item: Pick<FeedItem, 'id' | 'title' | 'url'>) => {
      const day = todayIn(timeZone, a.createdAt);
      if (day >= from && day <= to) add(day, { ...item, detail: period(a, viewer.locale), tone: 'warning', mine: true });
    };
    for (const a of await this.toDecide(viewer)) wait(a, { id: `request:${a.id}`, title: limit(fill(t.asked, a.employeeName)), url: this.url('/approvals') });
    for (const a of await this.absences.ownPending(viewer)) wait(a, { id: `own_request:${a.id}`, title: t.youAsked, url: this.url('/absences') });
    return items;
  }

  /** In the order of time. When there are too many: what waits, then the person's own, then the nearest to today. */
  private nearest(items: TimedItem[], max: number): FeedItem[] {
    const now = this.ctx.now().getTime();
    const rank = ({ item }: TimedItem) => (item.tone === 'warning' || item.tone === 'danger' ? 0 : item.mine ? 1 : 2);
    const distance = ({ at }: TimedItem) => Math.abs(at.getTime() - now);
    return items
      .sort((a, b) => rank(a) - rank(b) || distance(a) - distance(b) || a.item.id.localeCompare(b.item.id))
      .slice(0, max)
      .sort((a, b) => a.at.getTime() - b.at.getTime() || Number(b.item.allDay) - Number(a.item.allDay) || a.item.id.localeCompare(b.item.id))
      .map((i) => i.item);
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
    const decided = await this.decisions(viewer, since, now);
    const requests = (await this.toDecide(viewer)).filter((a) => a.createdAt >= since && a.createdAt <= now);
    const found: (Omit<NotificationItem, 'time'> & { at: Date })[] = [
      ...requests.map((a) => ({
        at: a.createdAt,
        id: `request:${a.id}`,
        kind: 'absence_to_decide',
        severity: 'warning' as const,
        title: limit(fill(t.asked, a.employeeName)),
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

  /** The requests on the approvals page of the application, which only supervisors and administrators have. */
  private async toDecide(viewer: SessionUser) {
    return hasRole(viewer.role, 'supervisor') ? this.absences.pending(viewer) : [];
  }

  /** Decisions of others on the person's own absences in a time range. */
  private async decisions(viewer: SessionUser, from: Date, to: Date) {
    const { rows } = await this.ctx.db.query<Period & { status: 'approved' | 'rejected' | 'cancelled'; at: Date }>(
      `SELECT id, start_date AS "startDate", end_date AS "endDate", status, decided_at AS at
         FROM absences
        WHERE employee_id = $1 AND status <> 'pending' AND decided_by IS DISTINCT FROM $2 AND decided_at BETWEEN $3 AND $4
        ORDER BY decided_at DESC, id LIMIT $5`,
      [viewer.employeeId, viewer.userId, from, to, MAX_NOTIFICATIONS],
    );
    return rows;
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

  /** A person for another app that refers to them. Nothing more than these may be added: see the integration contract. */
  person(p: VisibleEmployee): PersonItem {
    return {
      id: `employee:${p.id}`,
      name: p.name,
      email: p.workEmail,
      team: p.teamName ?? '',
      ...(p.archived ? { active: false } : {}),
      url: this.url(`/employees/${p.id}`),
    };
  }

  /** A new person for another app that prepares their start. Nothing more than these may be added either. */
  newcomer(p: Newcomer) {
    return {
      id: `employee:${p.id}`,
      name: p.name,
      email: p.workEmail,
      title: p.jobTitle,
      team: p.teamName ?? '',
      start: p.startDate,
      supervisor: p.supervisorName === null ? null : { name: p.supervisorName, email: p.supervisorEmail ?? '' },
      url: this.url(`/employees/${p.id}`),
    };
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
