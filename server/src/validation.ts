import { z } from 'zod';
import { MIN_PASSWORD_LENGTH } from './auth/password.ts';
import { ROLES } from './policy.ts';

/** One line of text: trimmed, normalised and without control characters. */
const line = (max: number, min = 0) =>
  z
    .string()
    .transform((s) => s.normalize('NFC').trim())
    .pipe(
      z
        .string()
        .min(min, 'required')
        .max(max, 'too_long')
        .regex(/^\P{Cc}*$/u, 'invalid_characters'),
    );

/** Free text, where line breaks are allowed. */
const text = (max: number) =>
  z
    .string()
    .transform((s) => s.normalize('NFC').replace(/\r\n?/g, '\n').trim())
    .pipe(
      z
        .string()
        .max(max, 'too_long')
        .regex(/^[\P{Cc}\n]*$/u, 'invalid_characters'),
    );

const email = z
  .string()
  .transform((s) => s.normalize('NFC').trim().toLowerCase())
  .pipe(z.email('invalid_email').max(254, 'too_long'));
const password = z.string().min(MIN_PASSWORD_LENGTH, 'too_short').max(200, 'too_long');
const locale = z.enum(['fi', 'en']);
const role = z.enum(ROLES);
const id = z.int().positive().max(Number.MAX_SAFE_INTEGER);
const date = z.iso.date('invalid_date').refine((d) => d >= '1900-01-01' && d <= '2200-12-31', 'invalid_date');

export const idParams = z.strictObject({ id: z.string().regex(/^[1-9]\d{0,15}$/).transform(Number) });

export const setupBody = z.strictObject({ name: line(120, 1), email, password, organizationName: line(120).default(''), locale, code: z.string().max(100).default('') });
export const loginBody = z.strictObject({ email: z.string().max(254).transform((s) => s.normalize('NFC').trim().toLowerCase()), password: z.string().max(200) });
/** `fromSuite`: the locale comes from the suite bar, so the dashboard already has it. */
export const profileBody = z.strictObject({ locale, fromSuite: z.boolean().default(false) });
export const passwordBody = z.strictObject({ currentPassword: z.string().max(200), newPassword: password });
export const settingsBody = z.strictObject({ organizationName: line(120) });

export const createUserBody = z.strictObject({ name: line(120, 1), email, password, role, locale: locale.default('fi') });
export const updateUserBody = z
  .strictObject({ name: line(120, 1), role, disabled: z.boolean(), password })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'empty');

export const teamBody = z.strictObject({ name: line(80, 1) });

const employeeFields = {
  name: line(120, 1),
  employeeNumber: line(30)
    .transform((s) => s || null)
    .nullable(),
  jobTitle: line(120),
  workEmail: z.union([z.literal(''), email]),
  workPhone: line(40).pipe(z.string().regex(/^[+\d ()/-]*$/, 'invalid_phone')),
  teamId: id.nullable(),
  supervisorId: id.nullable(),
  userId: id.nullable(),
};
export const createEmployeeBody = z.strictObject({
  ...employeeFields,
  employeeNumber: employeeFields.employeeNumber.default(null),
  jobTitle: employeeFields.jobTitle.default(''),
  workEmail: employeeFields.workEmail.default(''),
  workPhone: employeeFields.workPhone.default(''),
  teamId: employeeFields.teamId.default(null),
  supervisorId: employeeFields.supervisorId.default(null),
  userId: employeeFields.userId.default(null),
});
/** `version` is the one the person saw when they opened the form. */
export const updateEmployeeBody = z.strictObject({ ...z.strictObject(employeeFields).partial().shape, version: z.int().positive() });

export const employeeQuery = z.strictObject({
  q: z.string().max(100).default(''),
  teamId: z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).optional(),
  scope: z.enum(['all', 'reports', 'archived']).default('all'),
});

export const employmentBody = z
  .strictObject({
    kind: z.enum(['permanent', 'fixed_term', 'on_call', 'trainee']),
    startDate: date,
    endDate: date.nullable().default(null),
    weeklyHours: z.number().positive('invalid_hours').max(80, 'invalid_hours').multipleOf(0.01, 'invalid_hours').nullable().default(null),
  })
  .refine((e) => e.endDate === null || e.endDate >= e.startDate, { path: ['endDate'], message: 'before_start' })
  .refine((e) => e.kind !== 'fixed_term' || e.endDate !== null, { path: ['endDate'], message: 'fixed_term_needs_end' });

export const absenceTypeBody = z.strictObject({
  nameFi: line(60, 1),
  nameEn: line(60, 1),
  active: z.boolean(),
  /** Days of the week that use the balance, 1 = Monday. Empty: no balance. */
  balanceWeekdays: z.array(z.int().min(1).max(7)).transform((days) => [...new Set(days)].sort()),
});
export const balanceBody = z.strictObject({
  typeId: id,
  days: z
    .number()
    .min(-366, 'invalid_days')
    .max(366, 'invalid_days')
    .multipleOf(0.5, 'invalid_days')
    .refine((d) => d !== 0, 'invalid_days'),
  note: line(200, 1),
});

export const absenceBody = z
  .strictObject({ typeId: id, startDate: date, endDate: date, note: text(500).default('') })
  .refine((a) => a.endDate >= a.startDate, { path: ['endDate'], message: 'before_start' });
export const decisionBody = z
  .strictObject({ decision: z.enum(['approve', 'reject']), reason: text(500).default(''), version: z.int().positive() })
  .refine((d) => d.decision === 'approve' || d.reason !== '', { path: ['reason'], message: 'required' });
export const cancelBody = z.strictObject({ reason: text(500).default(''), version: z.int().positive() });

export const calendarQuery = z.strictObject({
  month: z.string().regex(/^(19|20|21)\d\d-(0[1-9]|1[0-2])$/),
  teamId: z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).optional(),
});

export const periodQuery = z.strictObject({ from: date, to: date }).refine((p) => p.to >= p.from, { path: ['to'], message: 'before_start' });

const years = z.int('invalid_years').min(1, 'invalid_years').max(50, 'invalid_years').nullable();
export const retentionBody = z.strictObject({ archivedYears: years, absenceYears: years, auditYears: years });

export const auditQuery = z.strictObject({ before: z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).optional() });

// Requests of Business Suite. A parameter that a later version of the contract adds is not an error.
const tz = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+/-]*$/)
  .refine((name) => {
    try {
      return Boolean(new Intl.DateTimeFormat('en', { timeZone: name }));
    } catch {
      return false;
    }
  }, 'invalid_time_zone')
  .optional();
export const demoQuery = z.object({ tz });
export const feedQuery = z.object({ date: date.optional(), tz });
export const agendaQuery = z
  // An unknown scope is the same as none.
  .object({ from: date, to: date, tz, scope: z.unknown().optional() })
  .refine((p) => p.to >= p.from, { path: ['to'], message: 'before_start' })
  .refine((p) => Date.parse(p.to) - Date.parse(p.from) <= 92 * 86_400_000, { path: ['to'], message: 'too_long' });
const upToYear = <T extends { from: string; to: string }>(period: z.ZodType<T>) =>
  period
    .refine((p) => p.to >= p.from, { path: ['to'], message: 'before_start' })
    .refine((p) => Date.parse(p.to) - Date.parse(p.from) < 366 * 86_400_000, { path: ['to'], message: 'too_long' });
/** The days away of one person for another app: of the one who asks, or of the one with the address. */
export const absencesQuery = upToYear(z.object({ from: date, to: date, email: z.string().trim().toLowerCase().min(3).max(254).optional() }));
/** The first days at work that another app asks for. */
export const newcomersQuery = upToYear(z.object({ from: date, to: date }));
const PERSON_ID = /^employee:([1-9]\d{0,8})$/;
/** Which people another app asks for: a search, or records it already refers to. */
export const peopleQuery = z.object({
  q: z.string().max(100).default(''),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  // An id that is well formed but not of this app is only not found.
  ids: z
    .string()
    .transform((s) => [...new Set(s.split(','))])
    .refine((ids) => ids.length <= 50 && ids.every((id) => /^[A-Za-z0-9_.:-]{1,80}$/.test(id)), { message: 'invalid_ids' })
    .transform((ids) => ids.map((id) => Number(PERSON_ID.exec(id)?.[1] ?? 0)).filter((id) => id > 0))
    .optional(),
});
export const notificationsQuery = z.object({
  since: z.iso
    .datetime({ offset: true })
    .transform((s) => new Date(s))
    .optional(),
});

export type CreateEmployee = z.output<typeof createEmployeeBody>;
export type UpdateEmployee = z.output<typeof updateEmployeeBody>;
export type BalanceChange = z.output<typeof balanceBody>;
export type NewAbsence = z.output<typeof absenceBody>;
export type Employment = z.output<typeof employmentBody>;
