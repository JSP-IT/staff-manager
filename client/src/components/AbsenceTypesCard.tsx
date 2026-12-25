import { useState, type FormEvent } from 'react';
import { api } from '../api/client.ts';
import type { AbsenceType } from '../api/types.ts';
import { useI18n } from '../i18n/index.tsx';
import { Card, ErrorNotice, Field, fieldErrors, Flash, useFlash, useLoader } from './ui.tsx';

interface FormState {
  id: number | null;
  nameFi: string;
  nameEn: string;
  active: boolean;
  balanceWeekdays: number[];
}
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

export function AbsenceTypesCard() {
  const { t, locale } = useI18n();
  const { data, error: loadError, reload } = useLoader(() => api.get<AbsenceType[]>('/api/absence-types'), []);
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [flash, setFlash] = useFlash();
  const errors = fieldErrors(error, t);
  const nameOf = (x: AbsenceType) => (locale === 'fi' ? x.nameFi : x.nameEn);

  /** 1 January 2024 was a Monday. */
  const weekday = (day: number, style: 'long' | 'short') =>
    new Intl.DateTimeFormat(locale === 'fi' ? 'fi-FI' : 'en-GB', { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, day)));

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      setForm(null);
      setFlash(t('common.saved'));
      await reload();
    } catch (err) {
      setError(err);
    }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const { id, ...body } = form;
    void act(() => (id === null ? api.post('/api/absence-types', body) : api.put(`/api/absence-types/${id}`, body)));
  };

  return (
    <Card
      title={t('types.title')}
      actions={
        !form && (
          <button type="button" className="button button--small" onClick={() => setForm({ id: null, nameFi: '', nameEn: '', active: true, balanceWeekdays: [] })}>
            {t('types.add')}
          </button>
        )
      }
    >
      <p className="muted small">{t('types.noHealth')}</p>
      <Flash message={flash} />
      <ErrorNotice error={error ?? loadError} />
      {form ? (
        <form onSubmit={save} noValidate>
          <Field label={t('types.nameFi')} error={errors.nameFi}>
            {(p) => <input {...p} required maxLength={60} lang="fi" value={form.nameFi} onChange={(e) => setForm({ ...form, nameFi: e.target.value })} />}
          </Field>
          <Field label={t('types.nameEn')} error={errors.nameEn}>
            {(p) => <input {...p} required maxLength={60} lang="en" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} />}
          </Field>
          <label className="check">
            <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> {t('types.active')}
          </label>
          <fieldset className="weekdays" aria-describedby="weekdays-hint">
            <legend>{t('types.weekdays')}</legend>
            {WEEKDAYS.map((day) => (
              <label key={day} className="check">
                <input
                  type="checkbox"
                  checked={form.balanceWeekdays.includes(day)}
                  onChange={(e) => setForm({ ...form, balanceWeekdays: WEEKDAYS.filter((d) => (d === day ? e.target.checked : form.balanceWeekdays.includes(d))) })}
                />{' '}
                {weekday(day, 'long')}
              </label>
            ))}
            <p id="weekdays-hint" className="field__hint">
              {t('types.weekdaysHint')}
            </p>
          </fieldset>
          <div className="form-actions">
            <button type="button" className="button button--ghost" onClick={() => setForm(null)}>
              {t('common.cancel')}
            </button>
            <button type="submit" className="button button--primary">
              {t('common.save')}
            </button>
          </div>
        </form>
      ) : (
        <ul className="compact-list">
          {(data ?? []).map((x) => (
            <li key={x.id}>
              <span>
                {nameOf(x)} {!x.active && <span className="badge badge--cancelled">{t('types.inactive')}</span>}
                {x.balanceWeekdays.length > 0 && (
                  <span className="muted block small">{t('types.uses', { days: x.balanceWeekdays.map((d) => weekday(d, 'short')).join(', ') })}</span>
                )}
              </span>
              <span className="row-tools">
                <button type="button" className="button button--small" aria-label={`${t('common.edit')}: ${nameOf(x)}`} onClick={() => setForm(x)}>
                  {t('common.edit')}
                </button>
                <button
                  type="button"
                  className="button button--small button--danger-ghost"
                  aria-label={`${t('common.delete')}: ${nameOf(x)}`}
                  onClick={() => window.confirm(t('types.confirmDelete', { name: nameOf(x) })) && void act(() => api.delete(`/api/absence-types/${x.id}`))}
                >
                  {t('common.delete')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
