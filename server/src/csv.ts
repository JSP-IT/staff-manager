type Cell = string | number | null;

/**
 * A CSV file that Excel opens as such in Finland: semicolons, a byte order mark and decimal commas. A text that a
 * spreadsheet would run as a formula gets an apostrophe in front.
 */
export function toCsv(rows: Cell[][], locale: 'fi' | 'en'): string {
  const cell = (value: Cell) => {
    if (value === null) return '';
    if (typeof value === 'number') return locale === 'fi' ? String(value).replace('.', ',') : String(value);
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[";\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return `\uFEFF${rows.map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`;
}
