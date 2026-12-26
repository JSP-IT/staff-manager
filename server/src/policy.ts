// Who may see and change what. Every permission of the application is decided here and nowhere else.
//
// Two checks protect a request:
//  1. Every route names its access level (`access()` in http.ts). The server does not start if a route has none.
//  2. What a person sees and changes of an employee depends on how the two are related (`relationTo`).

export const ROLES = ['employee', 'supervisor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/**
 * `public`: no sign-in. A role: a session of an account with at least that role. `suite` and `suiteAdmin`: an access
 * token of the single sign-on provider for JSP-IT Business Suite, with any role or with the administrator's.
 */
export type Access = 'public' | Role | 'suite' | 'suiteAdmin';

const RANK: Record<Role, number> = { employee: 0, supervisor: 1, admin: 2 };

export function hasRole(role: Role, needed: Role): boolean {
  return RANK[role] >= RANK[needed];
}

export interface Viewer {
  userId: number;
  role: Role;
  /** The viewer's own employee record, or null for an account without one. */
  employeeId: number | null;
}

/** An employee as stored. It never leaves the server as such: see `visibleEmployee`. */
export interface EmployeeRecord {
  id: number;
  userId: number | null;
  name: string;
  employeeNumber: string | null;
  jobTitle: string;
  workEmail: string;
  workPhone: string;
  teamId: number | null;
  teamName: string | null;
  supervisorId: number | null;
  supervisorName: string | null;
  archivedAt: Date | null;
  version: number;
}

export interface EmploymentRecord {
  id: number;
  kind: 'permanent' | 'fixed_term' | 'on_call' | 'trainee';
  startDate: string;
  endDate: string | null;
  weeklyHours: number | null;
}

/**
 * How the viewer is related to an employee:
 * - `admin`: sees and changes everything, also of an archived person
 * - `self`: the viewer's own record
 * - `supervisor`: the viewer is the person's own supervisor and has the role for it
 * - `colleague`: everyone else who has signed in
 */
export type Relation = 'admin' | 'self' | 'supervisor' | 'colleague';

export function relationTo(viewer: Viewer, employee: Pick<EmployeeRecord, 'id' | 'supervisorId'>): Relation {
  if (viewer.role === 'admin') return 'admin';
  if (viewer.employeeId !== null) {
    if (employee.id === viewer.employeeId) return 'self';
    if (employee.supervisorId === viewer.employeeId && hasRole(viewer.role, 'supervisor')) return 'supervisor';
  }
  return 'colleague';
}

/** An archived person is visible to administrators only. For the others the person does not exist. */
export function canSee(relation: Relation, employee: Pick<EmployeeRecord, 'archivedAt'>): boolean {
  return relation === 'admin' || employee.archivedAt === null;
}

export interface VisibleEmployee {
  id: number;
  name: string;
  jobTitle: string;
  workEmail: string;
  workPhone: string;
  teamId: number | null;
  teamName: string | null;
  supervisorId: number | null;
  supervisorName: string | null;
  relation: Relation;
  /** Fields the viewer may change. */
  editable: EmployeeField[];
  version: number;
  /** Missing when the viewer may not know the value. */
  employeeNumber?: string | null;
  userId?: number | null;
  archived?: boolean;
}

/** The part of an employee that the viewer may see. */
export function visibleEmployee(employee: EmployeeRecord, relation: Relation): VisibleEmployee {
  return {
    id: employee.id,
    name: employee.name,
    jobTitle: employee.jobTitle,
    workEmail: employee.workEmail,
    workPhone: employee.workPhone,
    teamId: employee.teamId,
    teamName: employee.teamName,
    supervisorId: employee.supervisorId,
    supervisorName: employee.supervisorName,
    relation,
    editable: editableFields(relation),
    version: employee.version,
    ...(relation === 'colleague' ? {} : { employeeNumber: employee.employeeNumber }),
    ...(relation === 'admin' ? { userId: employee.userId, archived: employee.archivedAt !== null } : {}),
  };
}

/**
 * The employments that the viewer may see, or null for none: administrators and the person see the whole history, the
 * supervisor only the one that is in force or comes next, and colleagues nothing.
 */
export function visibleEmployments(employments: EmploymentRecord[], relation: Relation, today: string): EmploymentRecord[] | null {
  if (relation === 'colleague') return null;
  if (relation !== 'supervisor') return employments;
  return employments
    .filter((e) => e.endDate === null || e.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, 1);
}

export const EMPLOYEE_FIELDS = [
  'name',
  'employeeNumber',
  'jobTitle',
  'workEmail',
  'workPhone',
  'teamId',
  'supervisorId',
  'userId',
] as const;
export type EmployeeField = (typeof EMPLOYEE_FIELDS)[number];

/** People keep their own work phone up to date. Everything else is for administrators. */
export function editableFields(relation: Relation): EmployeeField[] {
  if (relation === 'admin') return [...EMPLOYEE_FIELDS];
  if (relation === 'self') return ['workPhone'];
  return [];
}

/** The calendar of who is away: the person's own team, and everyone whose absences they see. Only the days. */
export function seesDaysAway(viewer: Viewer, employee: Pick<EmployeeRecord, 'id' | 'supervisorId'>, sameTeam: boolean): boolean {
  return sameTeam || relationTo(viewer, employee) !== 'colleague';
}

export type AbsenceStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface AbsenceRecord {
  id: number;
  employeeId: number;
  typeId: number;
  startDate: string;
  endDate: string;
  note: string;
  reason: string;
  status: AbsenceStatus;
  decidedByName: string | null;
  decidedAt: Date | null;
  createdAt: Date;
  version: number;
}

/** Approving, refusing and cancelling: the person's supervisor or an administrator, but nobody for themselves. */
export function decidesAbsences(viewer: Viewer, employee: Pick<EmployeeRecord, 'id' | 'supervisorId'>): boolean {
  const relation = relationTo(viewer, employee);
  return (relation === 'admin' || relation === 'supervisor') && employee.id !== viewer.employeeId;
}

/** Adding days to a leave balance or taking them away: administrators, but nobody for themselves. */
export function changesBalances(viewer: Viewer, employee: Pick<EmployeeRecord, 'id'>): boolean {
  return viewer.role === 'admin' && employee.id !== viewer.employeeId;
}

/** A file with everything stored about a person: the person and administrators. */
export function exportsPerson(relation: Relation): boolean {
  return relation === 'admin' || relation === 'self';
}

/**
 * The first day from which the viewer sees a person's absences, or null for none at all. Administrators and the person
 * see everything. A supervisor does not need what happened years ago, perhaps before they were the supervisor.
 */
export function absencesVisibleFrom(relation: Relation, today: string): string | null {
  if (relation === 'colleague') return null;
  return relation === 'supervisor' ? `${Number(today.slice(0, 4)) - 1}-01-01` : '0001-01-01';
}

/** What the viewer may do to an absence. The person may cancel their own until it begins. */
export function absenceActions(viewer: Viewer, employee: Pick<EmployeeRecord, 'id' | 'supervisorId'>, absence: AbsenceRecord, today: string): ('decide' | 'cancel')[] {
  const decides = decidesAbsences(viewer, employee);
  if (absence.status === 'pending') return [...(decides ? ['decide' as const] : []), ...(employee.id === viewer.employeeId ? ['cancel' as const] : [])];
  if (absence.status !== 'approved') return [];
  return decides || (employee.id === viewer.employeeId && absence.startDate > today) ? ['cancel'] : [];
}
