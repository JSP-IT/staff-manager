import { randomBytes } from 'node:crypto';
import { connect, type Db } from '../src/db/database.ts';

/** A PostgreSQL server where the tests may create databases. See CONTRIBUTING.md. */
const SERVER = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:test@127.0.0.1:55440/postgres';

/**
 * The databases of the organizations in organizations.test.ts, each of its own in PostgreSQL. A database that is in use
 * cannot be copied, renamed or dropped, so these also tell that nothing uses it any more.
 */
export class Databases {
  readonly #server: Db = connect({ url: SERVER, maxConnections: 1 });
  readonly #prefix = `test_${randomBytes(6).toString('hex')}_`;
  readonly #made = new Set<string>();

  constructor(_data: string, _file: string) {}

  async #create(name: string, from = 'template0'): Promise<void> {
    await this.#server.query(`CREATE DATABASE ${this.#prefix}${name} TEMPLATE ${from}`);
    this.#made.add(name);
  }
  async #drop(name: string): Promise<void> {
    await this.#server.query(`DROP DATABASE ${this.#prefix}${name}`);
    this.#made.delete(name);
  }
  /** What the file of the organization must say of its database. */
  async settings(name: string): Promise<Record<string, string>> {
    if (!this.#made.has(name)) await this.#create(name);
    const url = new URL(SERVER);
    url.pathname = `/${this.#prefix}${name}`;
    return { DATABASE_URL: url.href };
  }
  async exists(name: string): Promise<boolean> {
    return (await this.#server.query('SELECT 1 FROM pg_database WHERE datname = $1', [this.#prefix + name])).rows.length === 1;
  }
  /** A backup of a database that nothing uses. */
  async copy(name: string): Promise<void> {
    await this.#create(`${name}_copy`, this.#prefix + name);
  }
  /** Puts the backup in the place of the database, which nothing uses. */
  async restore(name: string): Promise<void> {
    await this.#drop(name);
    await this.#create(name, `${this.#prefix}${name}_copy`);
  }
  /** Makes the database of an organization that has not started yet unusable. */
  async spoil(name: string): Promise<void> {
    await this.#drop(name);
  }
  async repair(name: string): Promise<void> {
    await this.#create(name);
  }
  async close(): Promise<void> {
    for (const name of this.#made) await this.#server.query(`DROP DATABASE ${this.#prefix}${name} WITH (FORCE)`);
    await this.#server.close();
  }
}
