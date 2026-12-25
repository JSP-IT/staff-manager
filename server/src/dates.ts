/** Adds days to a date YYYY-MM-DD. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The same day some years earlier. 29 February becomes 1 March. */
export function yearsBefore(date: string, years: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

/** How many of the days from start to end are one of the weekdays, 1 = Monday. */
export function countWeekdays(start: string, end: string, weekdays: readonly number[]): number {
  let count = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (weekdays.includes(new Date(`${day}T00:00:00Z`).getUTCDay() || 7)) count++;
  }
  return count;
}

/** The first and the last day of a month YYYY-MM. */
export function monthDays(month: string): { first: string; last: string } {
  const next = new Date(`${month}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { first: `${month}-01`, last: addDays(next.toISOString().slice(0, 10), -1) };
}

/** The calendar date of an instant in a time zone, YYYY-MM-DD. */
export function todayIn(timeZone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** How far ahead of UTC the clocks of a time zone are at an instant, in whole seconds. */
function offsetSeconds(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const local = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'));
  return local / 1000 - Math.floor(at.getTime() / 1000);
}

/** The first instant of a calendar date in a time zone. Where the clocks skip midnight, the day begins later. */
export function startOfDay(date: string, timeZone: string): Date {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  // The offsets a day before and after cover a change of the clocks on the day itself.
  const starts = [-1, 1].map((day) => new Date(midnight - offsetSeconds(timeZone, new Date(midnight + day * 86_400_000)) * 1000));
  starts.sort((a, b) => a.getTime() - b.getTime());
  return starts.find((s) => todayIn(timeZone, s) === date) ?? starts[1]!;
}

/** RFC 3339 with the offset of the time zone, to the second: 2026-12-07T10:00:00+02:00. */
export function rfc3339(at: Date, timeZone: string): string {
  const offset = offsetSeconds(timeZone, at);
  const local = new Date(at.getTime() + offset * 1000).toISOString().slice(0, 19);
  const minutes = Math.round(Math.abs(offset) / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${local}${offset < 0 ? '-' : '+'}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}
