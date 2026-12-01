'use client';
import Link from 'next/link';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { CredentialForm } from '@/components/ClientIt';
import { useTenant } from '@/components/TenantShell';
import { Card, Empty, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { csvObjects } from '@/lib/csv';
import { date, downloadCsv } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const CRED_HEADERS = ['Client', 'Label', 'Host', 'Username', 'Password', 'Equipment', 'Notes'];

/** Client credentials vault: restricted by credentials.read / credentials.write; every reveal or copy is audited. */
export default function ClientCredentialsPage() {
  const { base, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const [clientId, setClientId] = useState('');
  const [q, setQ] = useState('');
  const list = useApi<{ items: any[] }>(`${base}/client-credentials${clientId ? `?clientId=${clientId}` : ''}`);
  const clients = useApi<{ id: string; label: string }[]>(can('clients.read') ? `${base}/r/clients/options` : null);
  const [editing, setEditing] = useState<any | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState('');
  const [msg, setMsg] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const act = useAction();
  const write = can('credentials.write');

  async function exportCsv() {
    const r = await act.run(() => api<{ items: any[] }>(`${base}/client-credentials/export`));
    if (r) downloadCsv(`client-credentials-${new Date().toISOString().slice(0, 10)}`, CRED_HEADERS, r.items.map((x) => [x.client, x.label, x.host, x.username, x.password, x.equipment, x.notes]));
  }
  async function importFile(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setMsg('');
    const rows = csvObjects(await file.text()).filter((o) => o.client && o.label).map((o) => ({
      client: o.client, label: o.label, host: o.host || null, username: o.username || null, password: o.password || null, equipment: o.equipment || null, notes: o.notes || null,
    }));
    if (!rows.length) { act.setError(tr('No rows with a client and a label found in the file.', 'Aucune ligne avec un client et un libellé dans le fichier.')); return; }
    const r = await act.run(() => api<{ created: number; updated: number }>(`${base}/client-credentials/import`, { method: 'POST', body: { rows } }));
    if (r) { setMsg(tr(`${r.created} added, ${r.updated} updated (matched by client + label). Blank password = kept.`, `${r.created} ajoutés, ${r.updated} mis à jour (par client + libellé). Mot de passe vide = conservé.`)); await list.reload(); }
  }

  const groups = useMemo(() => {
    const s = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const m = new Map<string, { client: any; rows: any[] }>();
    for (const c of list.data?.items ?? []) {
      if (s.length && !s.every((w) => [c.label, c.host, c.username, c.notes, c.asset, c.client?.legalName].some((v) => v?.toLowerCase().includes(w)))) continue;
      const g = m.get(c.clientId) ?? { client: c.client, rows: [] };
      g.rows.push(c);
      m.set(c.clientId, g);
    }
    return [...m.values()].sort((a, b) => (a.client?.legalName ?? '').localeCompare(b.client?.legalName ?? ''));
  }, [list.data, q]);
  const count = groups.reduce((n, g) => n + g.rows.length, 0);

  const fetchPassword = async (c: any) => shown[c.id] ?? (await act.run(() => api<{ password: string }>(`${base}/client-credentials/${c.id}/reveal`, { method: 'POST' })))?.password;
  async function reveal(c: any) {
    if (shown[c.id] !== undefined) { setShown(({ [c.id]: _, ...rest }) => rest); return; }
    const p = await fetchPassword(c);
    if (p !== undefined) setShown((s) => ({ ...s, [c.id]: p }));
  }
  async function copy(c: any, what: 'password' | 'username') {
    const v = what === 'username' ? c.username : await fetchPassword(c);
    if (v === undefined || v === null) return;
    await navigator.clipboard.writeText(v);
    setCopied(`${c.id}:${what}`);
    setTimeout(() => setCopied(''), 1500);
  }
  async function remove(c: any) {
    if (confirm(tr(`Delete the credential “${c.label}”?`, `Supprimer l’identifiant « ${c.label} » ?`)) && await act.run(() => api(`${base}/client-credentials/${c.id}`, { method: 'DELETE' }))) await list.reload();
  }

  return (
    <>
      <div className="page-head">
        <div><h1>🔒 {tr('Client credentials', 'Identifiants clients')}</h1>
          <p className="muted">{tr('Logins and passwords for client equipment and services. Passwords are encrypted; each Show or Copy is recorded in the audit trail with your name.', 'Identifiants et mots de passe des équipements et services clients. Les mots de passe sont chiffrés ; chaque affichage ou copie est enregistré dans le journal d’audit à votre nom.')}</p></div>
        <div className="row">
          {write && <>
            <button className="secondary" onClick={() => downloadCsv('client-credentials-template', CRED_HEADERS, [['ACME', 'Firewall admin', 'https://192.168.1.1', 'admin', 'P@ssw0rd', 'FW-01', 'Main gateway']])}>⬇ {tr('Template', 'Modèle')}</button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={importFile} />
            <button className="secondary" onClick={() => fileInput.current?.click()} disabled={act.busy}>⬆ {tr('Import CSV', 'Importer CSV')}</button>
          </>}
          <button className="secondary" onClick={exportCsv} disabled={act.busy || !list.data?.items.length}>⬇ {tr('Export (with passwords)', 'Exporter (avec mots de passe)')}</button>
          {write && <button onClick={() => setEditing({ clientId: clientId || undefined })}>＋ {tr('Add credential', 'Ajouter un identifiant')}</button>}
        </div>
      </div>
      <Card>
        <div className="row">
          {clients.data && <label>{tr('Client', 'Client')}<select value={clientId} onChange={(e) => setClientId(e.target.value)}><option value="">{tr('All clients', 'Tous les clients')}</option>{clients.data.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>}
          <label className="grow">{tr('Search', 'Rechercher')}<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('label, host, username, equipment…', 'libellé, hôte, identifiant, équipement…')} /></label>
          <span className="muted">{count} {tr('credentials', 'identifiants')}</span>
        </div>
      </Card>
      <ErrorText error={list.error || act.error} />
      {msg && <Card><p>✅ {msg} <button className="link" onClick={() => setMsg('')}>✕</button></p></Card>}
      {list.data && !groups.length ? <Card><Empty /></Card> : groups.map((g) => (
        <Card key={g.client?.id} title={<>{can('clients.read') ? <Link href={href(`clients/${g.client?.id}`)}>{g.client?.legalName}</Link> : g.client?.legalName} <span className="muted small">· {g.rows.length}</span></>}>
          <div className="table-wrap"><table>
            <thead><tr><th>{tr('Label', 'Libellé')}</th><th>{tr('Host / URL', 'Hôte / URL')}</th><th>{tr('Username', 'Identifiant')}</th><th>{tr('Password', 'Mot de passe')}</th><th>{tr('Equipment', 'Équipement')}</th><th>{tr('Updated', 'Mis à jour')}</th><th /></tr></thead>
            <tbody>{g.rows.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.label}</strong>{c.notes && <div className="muted small pre-wrap">{c.notes}</div>}</td>
                <td className="mono">{c.host ? (/^https?:\/\//i.test(c.host) ? <a href={c.host} target="_blank" rel="noreferrer noopener">{c.host}</a> : c.host) : '—'}</td>
                <td className="mono">{c.username ?? '—'}{c.username && <button className="link small" onClick={() => copy(c, 'username')}>{copied === `${c.id}:username` ? '✓' : '⧉'}</button>}</td>
                <td className="mono">{c.hasPassword ? (shown[c.id] ?? '••••••••') : '—'}</td>
                <td>{c.asset ?? '—'}</td><td className="small">{date(c.updatedAt, locale)}</td>
                <td className="actions">
                  {c.hasPassword && <>
                    <button className="link" onClick={() => reveal(c)}>{shown[c.id] !== undefined ? tr('Hide', 'Masquer') : tr('Show', 'Afficher')}</button>
                    <button className="link" onClick={() => copy(c, 'password')}>{copied === `${c.id}:password` ? '✓' : tr('Copy', 'Copier')}</button>
                  </>}
                  {write && <><button className="link" onClick={() => setEditing(c)}>✎</button><button className="link danger" onClick={() => remove(c)}>🗑</button></>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        </Card>
      ))}
      {editing && <CredentialForm clientId={editing.clientId} row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setShown({}); void list.reload(); }} />}
    </>
  );
}
