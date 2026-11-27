'use client';
import { Fragment, useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, CsvButton, ErrorText, useApi } from '@/components/ui';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Entry {
  id: string; createdAt: string; action: string; module: string; verb: string; entityType: string | null; entityId: string | null; ip: string | null;
  user: { id: string; name: string; username: string } | null; description: string; beforeData: unknown; afterData: unknown;
}

const VERB_TONE: Record<string, string> = {
  CREATE: 'ok', POST: 'ok', UPLOAD: 'ok', APPROVE: 'ok', GENERATE: 'ok', PAY: 'ok', APPLY: 'ok',
  UPDATE: 'info', SET: 'info', ASSIGN: 'info', SCHEDULE: 'info', DOWNLOAD: 'info', INVITE: 'info',
  DELETE: 'bad', CANCEL: 'bad', REVOKE: 'bad', REVERSE: 'bad', RESTORE: 'warn', REJECT: 'bad',
};
const pretty = (s: string) => s.replace(/[-_]/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export default function AuditPage() {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const [f, setF] = useState({ module: '', action: '', userId: '', from: '', to: '', q: '' });
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), limit: '50', ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
  const { data, error, loading } = useApi<{ items: Entry[]; total: number; limit: number }>(`${base}/audit?${qs}`);
  const facets = useApi<{ modules: string[]; actions: string[] }>(`${base}/audit/facets`);
  const users = useApi<{ id: string; label: string }[]>(`${base}/users/options`);
  const [open, setOpen] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => { setF({ ...f, [k]: v }); setPage(1); };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <>
      <div className="page-head">
        <h1>{tr('Audit trail', 'Piste d’audit')}</h1>
        {data && (
          <CsvButton name="audit-trail" headers={['Date', 'Username', 'Action', 'Module', 'Entity', 'Description', 'IP']}
            rows={data.items.map((a) => [a.createdAt, a.user?.username ?? '', a.verb, a.module, a.entityType ?? '', a.description, a.ip ?? ''])} />
        )}
      </div>
      <Card>
        <div className="filters">
          <label>{tr('Module', 'Module')}
            <select value={f.module} onChange={(e) => set('module', e.target.value)}>
              <option value="">{tr('All modules', 'Tous les modules')}</option>
              {facets.data?.modules.map((m) => <option key={m} value={m}>{pretty(m)}</option>)}
            </select>
          </label>
          <label>{tr('Action', 'Action')}
            <select value={f.action} onChange={(e) => set('action', e.target.value)}>
              <option value="">{tr('All actions', 'Toutes les actions')}</option>
              {facets.data?.actions.map((a) => <option key={a} value={a}>{pretty(a)}</option>)}
            </select>
          </label>
          <label>{tr('Username', 'Utilisateur')}
            <select value={f.userId} onChange={(e) => set('userId', e.target.value)}>
              <option value="">{tr('All users', 'Tous')}</option>
              {users.data?.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
            </select>
          </label>
          <label>{tr('From', 'Du')}<input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /></label>
          <label>{tr('To', 'Au')}<input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
          {Object.values(f).some(Boolean) && <button className="link" onClick={() => { setF({ module: '', action: '', userId: '', from: '', to: '', q: '' }); setPage(1); }}>{tr('Clear filters', 'Effacer les filtres')}</button>}
        </div>
      </Card>
      <ErrorText error={error} />
      <Card>
        <div className="table-wrap">
          <table className="audit-table">
            <thead>
              <tr><th>Date</th><th>{tr('Username', 'Utilisateur')}</th><th>{tr('Action', 'Action')}</th><th>{tr('Module', 'Module')}</th><th>{tr('Entity', 'Entité')}</th><th>{tr('Description', 'Description')}</th><th>IP</th></tr>
            </thead>
            <tbody>{data?.items.map((a) => (
              <Fragment key={a.id}>
                <tr onClick={() => setOpen(open === a.id ? null : a.id)} className="clickable">
                  <td className="nowrap">{date(a.createdAt, locale, true)}</td>
                  <td>{a.user ? <><div>{a.user.name}</div>{a.user.username !== a.user.name && <div className="muted small">{a.user.username}</div>}</> : <span className="muted">{tr('System', 'Système')}</span>}</td>
                  <td><span className={`verb ${VERB_TONE[a.verb] ?? 'info'}`}>{pretty(a.verb)}</span></td>
                  <td>{pretty(a.module)}</td>
                  <td>{a.entityType ? pretty(a.entityType) : '—'}</td>
                  <td>{a.description || <span className="muted">—</span>}</td>
                  <td className="nowrap muted">{a.ip}</td>
                </tr>
                {open === a.id && (
                  <tr><td colSpan={7}><pre className="json">{JSON.stringify({ action: a.action, entityId: a.entityId, before: a.beforeData, after: a.afterData }, null, 2)}</pre></td></tr>
                )}
              </Fragment>
            ))}</tbody>
          </table>
        </div>
        <div className="row pager">
          <span className="muted">{data ? tr(`${data.total} entries`, `${data.total} entrées`) : loading ? '…' : ''}</span>
          <button className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button>
          <span className="muted">{page} / {pages}</span>
          <button className="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>›</button>
        </div>
      </Card>
    </>
  );
}
