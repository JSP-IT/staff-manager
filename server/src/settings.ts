import type { Queryable } from './db/database.ts';

export interface Settings {
  organizationName: string;
}

export async function getSettings(db: Queryable): Promise<Settings> {
  const { rows } = await db.query<{ key: string; value: string }>('SELECT key, value FROM settings');
  return { organizationName: rows.find((r) => r.key === 'organizationName')?.value ?? '' };
}

export async function saveSettings(tx: Queryable, settings: Settings): Promise<void> {
  for (const [key, value] of Object.entries(settings)) {
    await tx.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]);
  }
}
