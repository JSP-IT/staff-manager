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
  actorName: string | null;
  targetName: string | null;
  employeeId: number | null;
}
