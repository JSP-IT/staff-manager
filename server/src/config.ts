import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface Config {
  host: string;
  port: number;
  /** PostgreSQL address, e.g. postgres://user:password@host:5432/staffmanager */
  databaseUrl: string;
  /** Directory with the built web client, or null to serve the API only. */
  clientDir: string | null;
  /** Mark session cookies Secure. Turn on whenever the app is served over HTTPS. */
  cookieSecure: boolean;
  /** Session lifetime without activity, in minutes. */
  sessionIdleMinutes: number;
  /** Maximum session lifetime, in hours. */
  sessionMaxHours: number;
  /** Believe X-Forwarded-For. Only behind a reverse proxy that sets it. */
  trustProxy: boolean;
  /** Decides which day "today" is, for employments that are in force. */
  timeZone: string;
  /** Language of the fictitious company that is added to an empty database, or null for none. */
  sampleData: 'fi' | 'en' | null;
  logLevel: string;
  /** The address that people use, without a slash at the end. */
  publicUrl: string | null;
  /** Single sign-on, or null when it is off. */
  oidc: OidcConfig | null;
  /** Whether people can sign in with a password. */
  localLogin: boolean;
  /** Address of the JSP-IT Business Suite dashboard, and the one for calls from this server. */
  suiteUrl: string | null;
  suiteInternalUrl: string | null;
  /** No outbound connections at all. */
  isolated: boolean;
  /** Names of the settings that isolated mode turns off. */
  ignoredSettings: string[];
}

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Name on the sign-in button. */
  providerName: string | null;
  redirectUri: string;
  postLogoutRedirectUri: string;
}

/** Name of the application in JSP-IT Business Suite, and its client id unless another one is set. */
export const APP_ID = 'staff-manager';

function bool(name: string, value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  // A typing error must not silently turn a protection off.
  throw new Error(`${name} must be true or false`);
}

/** SAMPLE_DATA: fi or en, or true for Finnish. */
function sampleData(value: string | undefined): Config['sampleData'] {
  if (value === 'fi' || value === 'en') return value;
  if (value === 'true') return 'fi';
  if (value === undefined || value === '' || value === 'false') return null;
  throw new Error('SAMPLE_DATA must be fi, en, true or false');
}

function int(name: string, value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number between ${min} and ${max}`);
  return n;
}

/** A value from NAME, or from the file that NAME_FILE names. Messages never repeat the value: it may have a password. */
function secret(env: NodeJS.ProcessEnv, name: string): string {
  const direct = env[name]?.trim();
  if (direct) return direct;
  const file = env[`${name}_FILE`]?.trim();
  if (!file) throw new Error(`${name} (or ${name}_FILE) is required`);
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    throw new Error(`${name}_FILE: cannot read ${file}`);
  }
}

function databaseUrl(env: NodeJS.ProcessEnv): string {
  const value = secret(env, 'DATABASE_URL');
  if (!/^postgres(ql)?:\/\//.test(value)) throw new Error('DATABASE_URL must start with postgres://');
  return value;
}

function timeZone(value: string | undefined): string {
  const zone = value?.trim() || 'Europe/Helsinki';
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
  } catch {
    throw new Error(`TIME_ZONE: unknown time zone ${zone}`);
  }
  return zone;
}

/** An http(s) address without a slash at the end, or null when it is not set. */
function address(env: NodeJS.ProcessEnv, name: string): string | null {
  const value = env[name]?.trim().replace(/\/+$/, '');
  if (!value) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw new Error(`${name} must be an address that starts with https:// or http://`);
  if (url.search || url.hash || url.username || url.password) throw new Error(`${name} must not have a user name, a query or a fragment`);
  return value;
}

/** Settings that would open a connection to another server. */
const OUTBOUND = [
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'OIDC_CLIENT_SECRET_FILE',
  'OIDC_PROVIDER_NAME',
  'SUITE_URL',
  'SUITE_INTERNAL_URL',
];

type Connections = Pick<Config, 'publicUrl' | 'oidc' | 'localLogin' | 'suiteUrl' | 'suiteInternalUrl' | 'isolated' | 'ignoredSettings'>;

/** Single sign-on and the suite, as the integration contract of JSP-IT Business Suite describes them. */
function connections(env: NodeJS.ProcessEnv): Connections {
  const isolated = bool('ISOLATED_MODE', env.ISOLATED_MODE, false);
  const localLogin = bool('AUTH_LOCAL_LOGIN', env.AUTH_LOCAL_LOGIN, true);
  if (isolated) {
    const ignoredSettings = [...OUTBOUND.filter((name) => env[name]?.trim()), ...(localLogin ? [] : ['AUTH_LOCAL_LOGIN'])];
    return { publicUrl: null, oidc: null, localLogin: true, suiteUrl: null, suiteInternalUrl: null, isolated, ignoredSettings };
  }
  const publicUrl = address(env, 'PUBLIC_URL');
  const issuer = address(env, 'OIDC_ISSUER');
  const suiteUrl = address(env, 'SUITE_URL');
  if (issuer && !publicUrl) throw new Error('PUBLIC_URL is required with OIDC_ISSUER');
  if (!issuer && !localLogin) throw new Error('AUTH_LOCAL_LOGIN=false needs single sign-on: set OIDC_ISSUER');
  return {
    publicUrl,
    oidc: issuer
      ? {
          issuer,
          clientId: env.OIDC_CLIENT_ID?.trim() || APP_ID,
          clientSecret: secret(env, 'OIDC_CLIENT_SECRET'),
          providerName: env.OIDC_PROVIDER_NAME?.trim() || null,
          redirectUri: `${publicUrl}/auth/oidc/callback`,
          postLogoutRedirectUri: `${publicUrl}/`,
        }
      : null,
    localLogin,
    suiteUrl,
    suiteInternalUrl: address(env, 'SUITE_INTERNAL_URL') ?? suiteUrl,
    isolated,
    ignoredSettings: [],
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  return {
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
    port: int('PORT', env.PORT, 3000, 1, 65535),
    databaseUrl: databaseUrl(env),
    clientDir: env.CLIENT_DIR === '' ? null : resolve(env.CLIENT_DIR ?? '../client/dist'),
    cookieSecure: bool('COOKIE_SECURE', env.COOKIE_SECURE, production),
    sessionIdleMinutes: int('SESSION_IDLE_MINUTES', env.SESSION_IDLE_MINUTES, 480, 5, 60 * 24 * 30),
    sessionMaxHours: int('SESSION_MAX_HOURS', env.SESSION_MAX_HOURS, 24 * 7, 1, 24 * 90),
    trustProxy: bool('TRUST_PROXY', env.TRUST_PROXY, false),
    timeZone: timeZone(env.TIME_ZONE),
    sampleData: sampleData(env.SAMPLE_DATA),
    logLevel: env.LOG_LEVEL || 'info',
    ...connections(env),
  };
}
