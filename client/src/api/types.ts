export type Locale = 'fi' | 'en';
export type Role = 'employee' | 'supervisor' | 'admin';
export const ROLES: Role[] = ['employee', 'supervisor', 'admin'];

export interface User {
  userId: number;
  employeeId: number | null;
  email: string;
  name: string;
  role: Role;
  locale: Locale;
}

export interface AuthStatus {
  setupRequired: boolean;
  user: User | null;
  organizationName?: string;
  /** Making a new administrator needs the code from the server log. */
  setupCode?: boolean;
  /** Whether people can sign in with a password. */
  localLogin: boolean;
  /** Single sign-on, or null when it is off. */
  sso: { providerName: string | null } | null;
  /** The page goes to single sign-on by itself. */
  ssoAuto?: boolean;
  signedOut?: boolean;
  /** Address of the JSP-IT Business Suite dashboard. */
  suiteUrl: string | null;
  suiteBar?: boolean;
  /** Whether the person can change a password here. */
  hasPassword?: boolean;
  /** No outbound connections. Only administrators are told. */
  isolated?: boolean;
}

export interface SuiteBarMessage {
  id: number;
  severity: 'info' | 'warning';
  text: string;
  link: string | null;
}

export interface SuiteBarState {
  unread: number;
  unreadText: string;
  complete: boolean;
  panelUrl: string;
  messages: SuiteBarMessage[];
  /** The language the person has chosen in the suite; missing when there is none. */
  language?: Locale;
}

export type EmployeeField = 'name' | 'employeeNumber' | 'jobTitle' | 'workEmail' | 'workPhone' | 'teamId' | 'supervisorId' | 'userId';

export interface Employee {
  id: number;
  name: string;
  jobTitle: string;
  workEmail: string;
  workPhone: string;
  teamId: number | null;
  teamName: string | null;
  supervisorId: number | null;
  supervisorName: string | null;
  relation: 'admin' | 'self' | 'supervisor' | 'colleague';
  editable: EmployeeField[];
  version: number;
  employeeNumber?: string | null;
  userId?: number | null;
  archived?: boolean;
}

export type EmploymentKind = 'permanent' | 'fixed_term' | 'on_call' | 'trainee';
export const EMPLOYMENT_KINDS: EmploymentKind[] = ['permanent', 'fixed_term', 'on_call', 'trainee'];

export interface Employment {
  id: number;
  kind: EmploymentKind;
  startDate: string;
  endDate: string | null;
  weeklyHours: number | null;
}

export interface EmployeeDetails extends Employee {
  employments: Employment[] | null;
}

export interface Team {
  id: number;
  name: string;
  memberCount: number;
}

export interface Account {
  id: number;
  email: string;
  name: string;
  role: Role;
  disabled: boolean;
  hasPassword: boolean;
  singleSignOn: boolean;
  employeeId: number | null;
}

export interface AuditItem {
  id: number;
  at: string;
  action: string;
  fields: string[];
  detail: string;
  entity: string;
  entityId: number | null;
  /** Done by the application itself. */
  automatic: boolean;
  actorName: string | null;
  targetName: string | null;
  employeeId: number | null;
}

export interface AbsenceType {
  id: number;
  nameFi: string;
  nameEn: string;
  active: boolean;
  /** Days of the week that use the balance, 1 = Monday. Empty: no balance. */
  balanceWeekdays: number[];
}

export type AbsenceStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface Absence {
  id: number;
  employeeId: number;
  typeId: number;
  startDate: string;
  endDate: string;
  note: string;
  reason: string;
  status: AbsenceStatus;
  decidedByName: string | null;
  decidedAt: string | null;
  createdAt: string;
  version: number;
  actions: ('decide' | 'cancel')[];
}

export interface AbsenceList {
  items: Absence[];
  canAdd: boolean;
}

export interface PendingAbsence extends Absence {
  employeeName: string;
  supervisorName: string | null;
  othersAway: string[];
  /** Days that approving would use, and what would be left. Null when the type has no balance. */
  balance: { uses: number; left: number } | null;
}

export interface BalanceEntry {
  id: number;
  days: number;
  note: string;
  /** The sum of older entries, which have been deleted. */
  carried: boolean;
  createdAt: string;
  createdByName: string | null;
  startDate: string | null;
  endDate: string | null;
}

export interface BalanceList {
  items: { typeId: number; left: number; waiting: number; entries: BalanceEntry[] }[];
  canChange: boolean;
}

/** Years that data is kept. Null: until someone deletes it. */
export interface Retention {
  archivedYears: number | null;
  absenceYears: number | null;
  auditYears: number | null;
}

export interface RetentionCounts {
  people: number;
  absences: number;
  auditEntries: number;
}

export interface CalendarPerson {
  employeeId: number;
  name: string;
  days: { startDate: string; endDate: string }[];
}
