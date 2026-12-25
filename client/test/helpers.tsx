import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { I18nProvider } from '../src/i18n/index.tsx';
import { ThemeProvider } from '../src/theme.tsx';
import { AuthProvider } from '../src/auth.tsx';
import type { Locale } from '../src/api/types.ts';

type Route = (url: string, init: RequestInit) => { status?: number; body?: unknown } | undefined;

/** Replaces fetch with a router of canned JSON responses and records every call. */
export function mockFetch(route: Route) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const res = route(url, init) ?? { status: 404, body: { error: 'not_found', message: 'Not found' } };
    const status = res.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(res.body ?? {}), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return calls;
}

export function renderWithProviders(ui: ReactNode, { locale = 'en' as Locale, path = '/' } = {}) {
  return render(
    <ThemeProvider>
      <I18nProvider locale={locale}>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
        </AuthProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

export const user = { userId: 3, employeeId: 30, email: 'sofia@example.com', name: 'Sofia Demola', role: 'employee', locale: 'en' } as const;
export const admin = { ...user, userId: 1, employeeId: null, name: 'Aino Esimerkki', role: 'admin' } as const;

export const colleague = {
  id: 31,
  name: 'Leo Testinen',
  jobTitle: 'Sales manager',
  workEmail: 'leo@example.com',
  workPhone: '050 555 0115',
  teamId: 1,
  teamName: 'Sales',
  supervisorId: null,
  supervisorName: null,
  relation: 'colleague',
  editable: [],
  version: 4,
  employments: null,
};
const all = ['name', 'employeeNumber', 'jobTitle', 'workEmail', 'workPhone', 'teamId', 'supervisorId', 'userId'];
export const own = { ...colleague, id: 30, name: 'Sofia Demola', relation: 'self', editable: ['workPhone'], employeeNumber: '1007', employments: [] };
export const managed = { ...own, relation: 'admin', editable: all, userId: 3, archived: false };
