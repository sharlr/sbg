'use client';
import Link from 'next/link';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ResourceForm, type ResourceMeta } from '@/components/ResourcePage';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, Empty, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { csvObjects } from '@/lib/csv';
import { date, downloadCsv, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const HEADERS = ['client', 'site', 'category', 'name', 'brand', 'model', 'serial_number', 'ip_address', 'hostname', 'os_version', 'installed_at', 'warranty_end', 'status', 'notes'];

/** Client inventory report: filters, grouped by client, import / export / print. */
export default function ClientInventoryPage() {
  const { base, href, can, ctx } = useTenant();
  const { tr, locale } = useI18n();
  const [f, setF] = useState({ clientId: '', categoryId: '', status: '', warranty: '', brand: '', q: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v.trim())).toString();
  const list = useApi<{ items: any[]; truncated: boolean }>(`${base}/client-inventory${qs ? `?${qs}` : ''}`);
  const clients = useApi<{ id: string; label: string }[]>(can('clients.read') ? `${base}/r/clients/options` : null);
  const categories = useApi<{ id: string; label: string }[]>(`${base}/r/asset-categories/options`);
  const metas = useApi<ResourceMeta[]>(`${base}/meta`);
  const meta = metas.data?.find((m) => m.name === 'client-assets');
  const [editing, setEditing] = useState<any | null>(null);
  const [msg, setMsg] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const act = useAction();
  const write = can('clientit.write');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const now = today();
  const soon = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
  const warranty = (a: any) => (!a.warrantyEnd ? null : a.warrantyEnd.slice(0, 10) < now ? 'expired' : a.warrantyEnd.slice(0, 10) <= soon ? 'soon' : 'ok');

  const items = list.data?.items ?? [];
  const groups = useMemo(() => {
    const m = new Map<string, { client: any; rows: any[] }>();
    for (const a of items) {
      const g = m.get(a.clientId) ?? { client: a.client, rows: [] };
      g.rows.push(a);
      m.set(a.clientId, g);
    }
    return [...m.values()].sort((a, b) => (a.client?.legalName ?? '').localeCompare(b.client?.legalName ?? ''));
  }, [items]);
  const byCategory = useMemo(() => {
    const c: Record<string, number> = {};
    for (const a of items) c[a.category.name] = (c[a.category.name] ?? 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [items]);
  const brands = useMemo(() => [...new Set(items.map((a) => a.brand).filter(Boolean))].sort(), [items]);
  const expired = items.filter((a) => warranty(a) === 'expired' && a.status !== 'RETIRED').length;
  const expiring = items.filter((a) => warranty(a) === 'soon' && a.status !== 'RETIRED').length;
  const filterLabel = [
    f.clientId && clients.data?.find((c) => c.id === f.clientId)?.label, f.categoryId && categories.data?.find((c) => c.id === f.categoryId)?.label, f.status, f.brand,
    f.warranty && { expired: tr('warranty expired', 'garantie expirée'), soon: tr('warranty ending ≤ 90 days', 'garantie finissant ≤ 90 jours'), valid: tr('under warranty', 'sous garantie'), none: tr('no warranty date', 'sans date de garantie') }[f.warranty],
    f.q && `“${f.q}”`,
  ].filter(Boolean).join(' · ');

  function exportCsv() {
    downloadCsv(`client-inventory-${now}`, HEADERS, items.map((a) => [
      a.client?.clientCode || a.client?.legalName, a.site ?? '', a.category.name, a.name, a.brand, a.model, a.serialNumber, a.ipAddress, a.hostname, a.osVersion,
      a.installedAt?.slice(0, 10), a.warrantyEnd?.slice(0, 10), a.status, a.notes,
    ]));
  }
  async function importFile(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setMsg('');
    const day = (v: string) => { const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v; };
    const rows = csvObjects(await file.text()).filter((o) => o.client && o.name).map((o) => ({
      client: o.client, site: o.site || null, category: o.category || null, name: o.name, brand: o.brand || null, model: o.model || null,
      serialNumber: o.serial_number || o.serial || null, ipAddress: o.ip_address || o.ip || null, hostname: o.hostname || null, osVersion: o.os_version || o.os || null,
      installedAt: o.installed_at ? day(o.installed_at) : null, warrantyEnd: o.warranty_end ? day(o.warranty_end) : null, status: o.status || null, notes: o.notes || null,
    }));
    if (!rows.length) { act.setError(tr('No rows with a client and a name found in the file.', 'Aucune ligne avec un client et un nom dans le fichier.')); return; }
    const r = await act.run(() => api<{ created: number; updated: number }>(`${base}/client-inventory/import`, { method: 'POST', body: { rows } }));
    if (r) { setMsg(tr(`${r.created} added, ${r.updated} updated (matched by client + serial number).`, `${r.created} ajoutés, ${r.updated} mis à jour (rapprochés par client + n° de série).`)); await list.reload(); }
  }
  async function remove(a: any) {
    if (confirm(tr(`Delete ${a.name}?`, `Supprimer ${a.name} ?`)) && await act.run(() => api(`${base}/r/client-assets/${a.id}`, { method: 'DELETE' }))) await list.reload();
  }

  return (
    <>
      <div className="page-head no-print">
        <div><h1>{tr('Client inventory', 'Inventaire client')}</h1><p className="muted">{tr('Equipment, software and licences installed at each client', 'Équipements, logiciels et licences installés chez chaque client')}</p></div>
        <div className="row">
          {write && <Link className="button secondary" href={href('r/asset-categories')}>🏷 {tr('Manage categories', 'Gérer les catégories')}</Link>}
          {write && <>
            <button className="secondary" onClick={() => downloadCsv('client-inventory-template', HEADERS, [['ABC', 'HQ', 'Firewall', 'FW-01', 'Fortinet', 'FortiGate 60F', 'FGT60F0000001', '192.168.1.1', 'fw01', 'FortiOS 7.4', '2025-01-15', '2028-01-15', 'ACTIVE', '']])}>⬇ {tr('Template', 'Modèle')}</button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={importFile} />
            <button className="secondary" onClick={() => fileInput.current?.click()} disabled={act.busy}>⬆ {tr('Import Excel (CSV)', 'Importer Excel (CSV)')}</button>
          </>}
          <button className="secondary" onClick={exportCsv} disabled={!items.length}>⬇ {tr('Export', 'Exporter')}</button>
          <button className="secondary" onClick={() => window.print()} disabled={!items.length}>🖨 {tr('Print', 'Imprimer')}</button>
          {write && meta && <button onClick={() => setEditing({ clientId: f.clientId || undefined, status: 'ACTIVE' })}>＋ {tr('Add equipment', 'Ajouter un équipement')}</button>}
        </div>
      </div>
      <Card>
        <div className="row no-print">
          {clients.data && <label>{tr('Client', 'Client')}<select value={f.clientId} onChange={set('clientId')}><option value="">{tr('All clients', 'Tous les clients')}</option>{clients.data.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>}
          <label>{tr('Category', 'Catégorie')}<select value={f.categoryId} onChange={set('categoryId')}><option value="">{tr('All', 'Toutes')}</option>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
          <label>{tr('Brand', 'Marque')}<input list="inv-brands" value={f.brand} onChange={set('brand')} /><datalist id="inv-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist></label>
          <label>{tr('Status', 'Statut')}<select value={f.status} onChange={set('status')}><option value="">{tr('All', 'Tous')}</option>{['ACTIVE', 'FAULTY', 'RETIRED'].map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>{tr('Warranty', 'Garantie')}<select value={f.warranty} onChange={set('warranty')}>
            <option value="">{tr('Any', 'Toutes')}</option><option value="expired">{tr('Expired', 'Expirée')}</option><option value="soon">{tr('Ending within 90 days', 'Finit sous 90 jours')}</option>
            <option value="valid">{tr('Under warranty', 'Sous garantie')}</option><option value="none">{tr('No date', 'Sans date')}</option>
          </select></label>
          <label className="grow">{tr('Search', 'Rechercher')}<input type="search" value={f.q} onChange={set('q')} placeholder={tr('name, model, serial, IP, host…', 'nom, modèle, n° série, IP, hôte…')} /></label>
        </div>
        <div className="print-only">
          <h2>{ctx.company?.legalName} — {tr('Client inventory', 'Inventaire client')}</h2>
          <p className="muted">{date(now, locale)}{filterLabel && ` · ${filterLabel}`}</p>
        </div>
        <div className="kpis inv-kpis">
          <div className="kpi"><span className="kpi-value">{items.length}</span><span className="kpi-label">{tr('Items', 'Éléments')}</span></div>
          <div className="kpi"><span className="kpi-value">{groups.length}</span><span className="kpi-label">{tr('Clients', 'Clients')}</span></div>
          <div className="kpi"><span className={`kpi-value ${expired ? 'error' : ''}`}>{expired}</span><span className="kpi-label">{tr('Warranty expired', 'Garantie expirée')}</span></div>
          <div className="kpi"><span className={`kpi-value ${expiring ? 'warn-text' : ''}`}>{expiring}</span><span className="kpi-label">{tr('Expiring ≤ 90 days', 'Expire ≤ 90 jours')}</span></div>
        </div>
        {!!byCategory.length && <p className="inv-cats">{byCategory.map(([c, n]) => <span key={c} className="chip">{c} <strong>{n}</strong></span>)}</p>}
      </Card>
      <ErrorText error={list.error || act.error} />
      {msg && <p className="ok">{msg}</p>}
      {list.data?.truncated && <p className="warn">{tr('Showing the first 5,000 items — narrow the filters.', 'Affichage des 5 000 premiers éléments — affinez les filtres.')}</p>}
      {list.data && !items.length ? <Card><Empty /></Card> : groups.map((g) => (
        <Card key={g.client?.id} title={<>{can('clients.read') ? <Link href={href(`clients/${g.client?.id}`)}>{g.client?.legalName}</Link> : g.client?.legalName} <span className="muted small">· {g.rows.length} {tr('items', 'éléments')}</span></>}>
          <div className="table-wrap"><table className="inv-table">
            <thead><tr>
              <th>{tr('Category', 'Catégorie')}</th><th>{tr('Name', 'Nom')}</th><th>{tr('Site', 'Site')}</th><th>{tr('Brand / model', 'Marque / modèle')}</th><th>{tr('Serial', 'N° série')}</th>
              <th>{tr('IP / host', 'IP / hôte')}</th><th>{tr('OS / firmware', 'OS / firmware')}</th><th>{tr('Installed', 'Installé')}</th><th>{tr('Warranty', 'Garantie')}</th><th>{tr('Status', 'Statut')}</th>{write && <th className="no-print" />}
            </tr></thead>
            <tbody>{g.rows.map((a) => {
              const w = warranty(a);
              return (
                <tr key={a.id} className={a.status === 'RETIRED' ? 'faded' : ''}>
                  <td><span className="chip small">{a.category.name}</span></td><td><strong>{a.name}</strong>{a.notes && <div className="muted small">{a.notes}</div>}</td><td>{a.site ?? '—'}</td>
                  <td>{[a.brand, a.model].filter(Boolean).join(' ') || '—'}</td><td className="mono">{a.serialNumber ?? '—'}</td>
                  <td className="mono">{[a.ipAddress, a.hostname].filter(Boolean).join(' · ') || '—'}</td><td>{a.osVersion ?? '—'}</td>
                  <td>{a.installedAt ? date(a.installedAt, locale) : '—'}</td>
                  <td className={w === 'expired' ? 'error' : w === 'soon' ? 'warn-text' : ''}>{a.warrantyEnd ? date(a.warrantyEnd, locale) : '—'}</td>
                  <td><Badge value={a.status} /></td>
                  {write && <td className="actions no-print"><button className="link" onClick={() => setEditing(a)}>✎</button><button className="link danger" onClick={() => remove(a)}>🗑</button></td>}
                </tr>
              );
            })}</tbody>
          </table></div>
        </Card>
      ))}
      {editing && meta && <ResourceForm meta={meta} row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void list.reload(); }} />}
    </>
  );
}
