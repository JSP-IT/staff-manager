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
