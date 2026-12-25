import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App.tsx';
import { admin, colleague, managed, mockFetch, own, renderWithProviders, user } from './helpers.tsx';

type Body = { status?: number; body?: unknown };
/** The server's answers by "METHOD path", with everyone signed in as `who`. */
function start(path: string, who: object | null, answers: Record<string, Body | unknown[]> = {}) {
  const calls = mockFetch((url, init) => {
    const key = `${init.method} ${url}`;
    if (key in answers) return Array.isArray(answers[key]) ? { body: answers[key] } : (answers[key] as Body);
    if (key === 'GET /api/auth/status') return { body: { setupRequired: false, user: who, organizationName: 'Example Ltd' } };
    if (init.method === 'GET') return { body: [] };
    return undefined;
  });
  renderWithProviders(<AppRoutes />, { path });
  const sent = (method: string, url: string) => calls.filter((c) => c.init.method === method && c.url === url).map((c) => JSON.parse(String(c.init.body)));
  return { calls, sent };
}

describe('signing in', () => {
  it('shows the sign-in page without a session, and the reason of a failure', async () => {
    start('/', null, { 'POST /api/auth/login': { status: 401, body: { error: 'invalid_credentials', message: 'x' } } });
    await userEvent.type(await screen.findByLabelText('Email'), 'a@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password.');
  });

  it('returns to sign-in when the session has ended', async () => {
    start('/employees', user, { 'GET /api/employees?scope=all': { status: 401, body: { error: 'unauthenticated' } } });
    expect(await screen.findByText('Your session has ended. Sign in again.')).toBeInTheDocument();
  });

  it('tells when the server cannot be reached instead of asking to sign in', async () => {
    start('/', null, { 'GET /api/auth/status': { status: 500, body: {} } });
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('stays on the page and says so when signing out fails', async () => {
    start('/teams', user, { 'POST /api/auth/logout': { status: 500, body: {} } });
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('you are still signed in');
  });
});

describe('menu and pages by role', () => {
  it('an employee has no administration and cannot open it by address', async () => {
    start('/audit', user, { 'GET /api/employees/30': { body: own } });
    expect(await screen.findByRole('heading', { name: 'Hello, Sofia' })).toBeInTheDocument();
    const menu = within(screen.getByRole('navigation', { name: 'Main menu' }));
    expect(menu.getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'People', 'Teams', 'Settings']);
  });

  it('an administrator has', async () => {
    start('/', admin);
    const menu = within(await screen.findByRole('navigation', { name: 'Main menu' }));
    expect(menu.getAllByRole('link').map((l) => l.textContent)).toEqual(['Home', 'People', 'Teams', 'Accounts', 'Audit log', 'Settings']);
    expect(await screen.findByText(/not linked to a person/)).toBeInTheDocument();
  });
});

describe('a person', () => {
  it('a colleague sees contact details, but no employments, number or buttons', async () => {
    start('/employees/31', user, { 'GET /api/employees/31': { body: colleague } });
    expect(await screen.findByRole('link', { name: '050 555 0115' })).toHaveAttribute('href', 'tel:0505550115');
    for (const text of ['Employments', 'Employee number', 'Edit', 'Archive']) expect(screen.queryByText(text)).not.toBeInTheDocument();
  });

  it('people edit only their phone, and only the change is sent', async () => {
    const { sent } = start('/employees/30/edit', user, { 'GET /api/employees/30': { body: own }, 'PATCH /api/employees/30': { body: own } });
    const phone = await screen.findByLabelText(/Work phone/);
    expect(screen.getAllByRole('textbox')).toEqual([phone]);
    await userEvent.clear(phone);
    await userEvent.type(phone, '040 1');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('PATCH', '/api/employees/30')).toEqual([{ workPhone: '040 1', version: 4 }]));
  });

  it('shows an invalid field and a conflict in the language of the person', async () => {
    const { sent } = start('/employees/new', admin, {
      'POST /api/employees': { status: 400, body: { error: 'validation', issues: [{ path: 'name', message: 'required' }] } },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByLabelText('Name')).toHaveAccessibleDescription('Fill in this field.');
    expect(sent('POST', '/api/employees')).toEqual([{ name: '' }]);
  });

  it('is archived only after a confirmation', async () => {
    const { sent } = start('/employees/30', admin, { 'GET /api/employees/30': { body: managed }, 'POST /api/employees/30/archive': { status: 204 } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(sent('POST', '/api/employees/30/archive')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(sent('POST', '/api/employees/30/archive')).toHaveLength(1));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('leaves the page before another one is there', async () => {
    start('/employees/30', admin, {
      'GET /api/employees/30': { body: { ...managed, supervisorId: 40, supervisorName: 'Eero Malli' } },
      'GET /api/employees/40': { status: 500, body: {} },
    });
    await userEvent.click(await screen.findByRole('link', { name: 'Eero Malli' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();
  });

  it('gets an employment, with a decimal comma in the hours', async () => {
    const { sent } = start('/employees/30', admin, {
      'GET /api/employees/30': { body: managed },
      'POST /api/employees/30/employments': { status: 409, body: { error: 'employment_overlap', message: 'x' } },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add employment' }));
    await userEvent.type(screen.getByLabelText('Start date'), '2026-01-01');
    await userEvent.type(screen.getByLabelText(/Weekly hours/), '37,5');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('another employment at the same time');
    expect(sent('POST', '/api/employees/30/employments')).toEqual([{ kind: 'permanent', startDate: '2026-01-01', endDate: null, weeklyHours: 37.5 }]);
  });
});

describe('lists', () => {
  it('search people without putting the name in the page address', async () => {
    const { calls } = start('/employees', user, { 'GET /api/employees?scope=all': [colleague] });
    expect(await screen.findByRole('link', { name: 'Leo Testinen' })).toHaveAttribute('href', '/employees/31');
    await userEvent.type(screen.getByRole('searchbox'), 'nobody');
    expect(await screen.findByText('No people found.')).toBeInTheDocument();
    expect(calls.map((c) => c.url)).toContain('/api/employees?q=nobody&scope=all');
    expect(window.location.search).toBe('');
  });

  it('the audit log shows older entries after the newer ones, and roles in words', async () => {
    const item = { at: '2026-12-25T10:00:00Z', action: 'user.update', fields: ['role'], detail: 'employee > admin', entity: 'user', entityId: 3, actorName: 'Aino', targetName: 'Sofia', employeeId: null };
    start('/audit', admin, {
      'GET /api/audit': { body: { items: [{ ...item, id: 9 }], next: 9 } },
      'GET /api/audit?before=9': { body: { items: [{ ...item, id: 8, action: 'employee.delete', fields: [], detail: '', entityId: 7, targetName: null }], next: null } },
    });
    expect(await screen.findByText('Employee → Administrator')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByText('Deleted (no. 7)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show older' })).not.toBeInTheDocument();
  });
});
