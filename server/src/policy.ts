// Who may see and change what. Every permission of the application is decided here and nowhere else.
//
// Two checks protect a request:
//  1. Every route names its access level (`access()` in http.ts). The server does not start if a route has none.
//  2. What a person sees and changes of an employee depends on how the two are related (`relationTo`).

export const ROLES = ['employee', 'supervisor', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** `public`: no sign-in. The others need an account with at least that role. */
export type Access = 'public' | Role;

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
