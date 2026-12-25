import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, type MessageKey } from '../src/i18n/en.ts';
import { fi } from '../src/i18n/fi.ts';
import { translate } from '../src/i18n/index.tsx';

const read = (dir: string) =>
  readdirSync(join(import.meta.dirname, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('i18n'))
    .map((f) => readFileSync(join(import.meta.dirname, dir, f), 'utf8'))
    .join('\n');
const server = read('../../server/src');
const found = (re: RegExp) => [...new Set([...server.matchAll(re)].map((m) => m[1]!))];

describe('translations', () => {
  it('have the same messages and placeholders in both languages', () => {
    expect(Object.keys(fi).sort()).toEqual(Object.keys(en).sort());
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const k of Object.keys(en) as MessageKey[]) {
      expect(fi[k], k).not.toBe('');
      expect(vars(fi[k]), k).toBe(vars(en[k]));
    }
  });

  it('use the singular form for one', () => {
    expect(translate('fi', 'employees.count', { count: 1 })).toBe('1 henkilö');
    expect(translate('en', 'employees.count', { count: 0 })).toBe('0 people');
  });

  it('write numbers as the language does', () => {
    expect(translate('fi', 'absence.days', { count: -2.5 })).toBe('−2,5 päivää');
    expect(translate('en', 'absence.days', { count: 2.5 })).toBe('2.5 days');
    expect(translate('fi', 'audit.deleted', { id: 12345 })).toContain('12345');
  });

  it('cover every conflict that the server reports', () => {
    const codes = found(/conflict\((?:'[^']*'|"[^"]*"), '(\w+)'\)/g);
    expect(codes.length).toBeGreaterThan(10);
    for (const code of [...codes, 'last_admin', 'rate_limited', 'wrong_password', 'wrong_setup_code']) expect(Object.keys(en)).toContain(`error.${code}`);
  });

  it('cover every action and field of the audit log', () => {
    const actions = found(/action: '([\w.]+)'/g);
    expect(actions.length).toBeGreaterThan(10);
    for (const action of actions) expect(Object.keys(en)).toContain(`action.${action}`);
    for (const field of ['name', 'jobTitle', 'employeeNumber', 'workEmail', 'workPhone', 'teamId', 'supervisorId', 'userId', 'kind', 'startDate', 'endDate', 'weeklyHours', 'role', 'disabled', 'password', 'email', 'singleSignOn', 'organizationName', 'archivedYears', 'absenceYears', 'auditYears'])
      expect(Object.keys(en)).toContain(`field.${field}`);
  });

  it('have no message that nothing uses', () => {
    const client = read('../src');
    const dynamic = /^((action|field|issue|error|kind|role|theme|employees\.scope|absence\.status)\.|retention\.\w+Hint$)/;
    const unused = Object.keys(en).filter((k) => !dynamic.test(k) && !client.includes(`'${k.replace(/\.one$/, '')}'`));
    expect(unused).toEqual([]);
  });
});
