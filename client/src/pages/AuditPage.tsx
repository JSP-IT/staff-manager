import { useState } from 'react';
import { Link } from 'react-router';
import { api, qs } from '../api/client.ts';
import type { AuditItem } from '../api/types.ts';
import { Card, EmptyState, ErrorNotice, Loading, PageHeader, useLoader } from '../components/ui.tsx';
import { en, type MessageKey } from '../i18n/en.ts';
import { useI18n } from '../i18n/index.tsx';

interface Page {
  items: AuditItem[];
  next: number | null;
}

export function AuditPage() {
  const { t, formatDateTime } = useI18n();
  const load = (before?: number | null) => api.get<Page>(`/api/audit${qs({ before })}`);
  const { data, setData, error: loadError } = useLoader(() => load(), []);
  const [error, setError] = useState<unknown>(null);

  /** A text that has a translation, or else the text itself. */
  const known = (key: string, otherwise: string) => (key in en ? t(key as MessageKey) : otherwise);
  const roles = (detail: string) => detail.split(' > ').map((r) => known(`role.${r}`, r)).join(' → ');
  const older = async () => {
    try {
      const page = await load(data!.next);
      setData({ items: [...data!.items, ...page.items], next: page.next });
      setError(null);
    } catch (err) {
      setError(err);
    }
  };

  if (!data) return loadError ? <ErrorNotice error={loadError} /> : <Loading />;
  return (
    <>
      <PageHeader title={t('audit.title')} subtitle={t('audit.subtitle')} />
      <ErrorNotice error={error} />
      <Card className="table-card">
        {data.items.length === 0 ? (
          <EmptyState>{t('audit.empty')}</EmptyState>
        ) : (
          <table className="table table--responsive">
            <thead>
              <tr>
                <th scope="col">{t('audit.at')}</th>
                <th scope="col">{t('audit.actor')}</th>
                <th scope="col">{t('audit.action')}</th>
                <th scope="col">{t('audit.target')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id}>
                  <td data-label={t('audit.at')} className="nowrap">
                    {formatDateTime(i.at)}
                  </td>
                  <td data-label={t('audit.actor')}>{i.automatic ? t('audit.automatic') : (i.actorName ?? t('audit.unknown'))}</td>
                  <td data-label={t('audit.action')}>
                    <span>
                      {known(`action.${i.action}`, i.action)}
                      {i.fields.length > 0 && <span className="muted block small">{i.fields.map((f) => known(`field.${f}`, f)).join(', ')}</span>}
                      {i.detail && <span className="muted block small">{roles(i.detail)}</span>}
                    </span>
                  </td>
                  <td data-label={t('audit.target')}>
                    {i.employeeId ? <Link to={`/employees/${i.employeeId}`}>{i.targetName}</Link> : (i.targetName ?? (i.entityId ? t('audit.deleted', { id: i.entityId }) : '–'))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {data.next !== null && (
        <button type="button" className="button" onClick={() => void older()}>
          {t('audit.older')}
        </button>
      )}
    </>
  );
}
