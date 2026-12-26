import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App.tsx';
import { browser } from '../src/api/client.ts';
import { SUITE_BAR_REFRESH_MS } from '../src/components/SuiteBar.tsx';
import { admin, mockFetch, renderWithProviders, user } from './helpers.tsx';

type Answer = { status?: number; body?: unknown };
const SUITE = 'https://suite.example.test';

function start(path: string, status: object, answers: Record<string, Answer | (() => Answer)> = {}, locale: 'fi' | 'en' = 'en') {
  const go = vi.spyOn(browser, 'go').mockImplementation(() => undefined);
  const calls = mockFetch((url, init) => {
    const key = `${init.method ?? 'GET'} ${url}`;
    const answer = answers[key];
    if (answer) return typeof answer === 'function' ? answer() : answer;
    if (key === 'GET /api/auth/status') return { body: { setupRequired: false, user: null, localLogin: true, sso: null, suiteUrl: null, ...status } };
    return init.method === 'GET' ? { body: [] } : undefined;
  });
  renderWithProviders(<AppRoutes />, { path, locale });
  return { go, calls: () => calls.map((c) => `${c.init.method ?? 'GET'} ${c.url}`) };
}
afterEach(() => vi.useRealTimers());

const only = { localLogin: false, sso: { providerName: null } };

describe('the sign-in page', () => {
  it('offers both ways, and single sign-on keeps the wanted page', async () => {
    start('/employees?q=a', { sso: { providerName: 'Example' } });
    expect(await screen.findByRole('link', { name: 'Sign in: Example' })).toHaveAttribute('href', '/auth/oidc/login?next=%2Femployees%3Fq%3Da');
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it('goes to single sign-on by itself when the server says so', async () => {
    const { go } = start('/approvals', { ...only, ssoAuto: true });
    await waitFor(() => expect(go).toHaveBeenCalledWith('/auth/oidc/login?next=%2Fapprovals'));
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('stays and says so after signing out', async () => {
    const { go } = start('/', { ...only, ssoAuto: false, signedOut: true });
    expect(await screen.findByText('You have signed out.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with single sign-on' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(go).not.toHaveBeenCalled();
  });

  it('signing out goes on to the provider', async () => {
    const { go } = start('/teams', { ...only, user }, { 'POST /api/auth/logout': { body: { ok: true, logoutUrl: 'https://auth.example.test/logout' } } });
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://auth.example.test/logout'));
    expect(screen.getByText('You have signed out.')).toBeInTheDocument();
  });

  it('an ended session goes back through single sign-on', async () => {
    let signedIn = true;
    const { go } = start('/teams', {}, {
      'GET /api/auth/status': () => ({ body: { setupRequired: false, ...only, suiteUrl: null, ...(signedIn ? { user } : { user: null, ssoAuto: true }) } }),
      'GET /api/teams': () => {
        signedIn = false;
        return { status: 401, body: { error: 'unauthenticated' } };
      },
    });
    await waitFor(() => expect(go).toHaveBeenCalledWith('/auth/oidc/login?next=%2Fteams'));
  });

  it('asks for the code of the log when there is data already', async () => {
    const { calls } = start('/', { setupRequired: true, setupCode: true }, { 'POST /api/auth/setup': { status: 400, body: { error: 'wrong_setup_code', message: 'x' } } });
    await userEvent.type(await screen.findByLabelText('Code'), 'guess');
    expect(screen.queryByLabelText(/Organisation/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The code is not correct');
    expect(calls()).toContain('POST /api/auth/setup');
  });
});

describe('accounts and passwords', () => {
  const account = { id: 1, email: 'a@example.com', name: 'Aino', role: 'admin', disabled: false, employeeId: null, hasPassword: false, singleSignOn: true };

  it('with single sign-on only there is nothing about passwords', async () => {
    start('/users', { ...only, user: admin }, { 'GET /api/users': { body: [account] } });
    expect(await screen.findByText(/Accounts come with single sign-on/)).toBeInTheDocument();
    for (const name of ['Set password', 'Add account']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('without single sign-on an account without a password is pointed out', async () => {
    start('/users', { user: admin }, { 'GET /api/users': { body: [account] } });
    expect(await screen.findByText('No password, so cannot sign in')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set password' })).toBeInTheDocument();
  });

  it('the settings tell where the password is', async () => {
    start('/settings', { ...only, user, hasPassword: false });
    expect(await screen.findByText(/Change your password there/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });
});

describe('isolated mode', () => {
  it.each([
    ['en', 'Isolated', /makes no outbound connections/, { ...admin }],
    ['fi', 'Eristetty', /ei ota yhteyksiä ulospäin/, { ...admin, locale: 'fi' }],
  ] as const)('is told to administrators in %s', async (locale, badge, notice, who) => {
    start('/settings', { user: who, isolated: true, hasPassword: true }, { 'GET /api/retention': { body: { archivedYears: null, absenceYears: null, auditYears: null } } }, locale);
    expect((await screen.findAllByText(badge)).length).toBeGreaterThan(0);
    expect(screen.getByText(notice)).toBeInTheDocument();
  });
});

describe('the suite bar', () => {
  const bar = { unread: 3, unreadText: '3 unread', complete: true, panelUrl: `${SUITE}/notifications`, messages: [{ id: 7, severity: 'warning', text: '<b>Break</b> at 8', link: null }] };
  const inSuite = { ...only, user, suiteUrl: SUITE, suiteBar: true };

  it('has a link to the dashboard, a bell with the count in words, and messages as plain text', async () => {
    const { calls } = start('/teams', inSuite, { 'GET /api/suite-bar': { body: bar }, 'POST /api/suite-bar/messages/7/dismiss': { status: 204 } });
    const bells = await screen.findAllByRole('link', { name: 'Notifications, 3 unread' });
    expect(bells[0]).toHaveAttribute('href', bar.panelUrl);
    // First in the top bar of small screens, after the menu button, and first in the sidebar of wide ones.
    const back = screen.getAllByRole('link', { name: 'JSP-IT Business Suite' });
    expect(back.map((a) => a.getAttribute('href'))).toEqual([`${SUITE}/`, `${SUITE}/`]);
    expect(screen.getByRole('banner').querySelector('a, .topbar__brand')).toBe(back[0]);
    expect(screen.getByRole('complementary').querySelector('a, .sidebar__brand')).toBe(back[1]);
    expect(back[0]).toHaveTextContent('Suite');
    const main = within(screen.getByRole('main'));
    expect(main.getByText('<b>Break</b> at 8')).toBeInTheDocument();
    expect(main.getByText('Warning:')).toBeInTheDocument();
    await userEvent.click(main.getByRole('button', { name: 'Dismiss' }));
    expect(main.queryByText('<b>Break</b> at 8')).not.toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
    expect(calls()).toContain('POST /api/suite-bar/messages/7/dismiss');
  });

  it('tells a screen reader only when the count grows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let unread = 1;
    start('/teams', inSuite, { 'GET /api/suite-bar': () => ({ body: { ...bar, unread, unreadText: `${unread} unread`, messages: [] } }) });
    await screen.findAllByRole('link', { name: 'Notifications, 1 unread' });
    expect(screen.queryByText('1 unread')).not.toBeInTheDocument();
    unread = 2;
    await act(() => vi.advanceTimersByTimeAsync(SUITE_BAR_REFRESH_MS));
    expect(await screen.findByText('2 unread')).toHaveAttribute('aria-live', 'polite');
  });

  it.each([{ status: 204 }, { status: 500, body: {} }])('without an answer (%o) the page works and only the link is shown', async (answer) => {
    start('/teams', inSuite, { 'GET /api/suite-bar': answer });
    expect(await screen.findByRole('heading', { name: 'Teams' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'JSP-IT Business Suite' })).toHaveLength(2);
    expect(screen.queryByRole('link', { name: /Notifications/ })).not.toBeInTheDocument();
  });

  it('is not asked for without the suite', async () => {
    const { calls } = start('/teams', { user });
    await screen.findByRole('heading', { name: 'Teams' });
    expect(calls()).not.toContain('GET /api/suite-bar');
    expect(screen.queryByRole('link', { name: /Suite/ })).not.toBeInTheDocument();
  });
});
