'use client';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { LocationPicker } from './LocationPicker';
import { api } from '@/lib/api';
import { csvObjects } from '@/lib/csv';
import { date, downloadCsv, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useTenant } from './TenantShell';
import { Badge, Card, CsvButton, Empty, ErrorText, Modal, RefSelect, useAction, useApi } from './ui';

export interface FieldMeta {
  name: string; type: string; label: [string, string]; required?: boolean; options?: string[]; ref?: string; list?: boolean;
}
export interface ResourceMeta { name: string; title: [string, string]; display: string; canWrite: boolean; numberField: string | null; fields: FieldMeta[] }

/** Generic list + create/edit/deactivate screen driven by the API's resource metadata. */
export function ResourcePage({ resource, rowActions, filter, embedded, headExtra }: {
  resource: string; rowActions?: (row: any, reload: () => void) => ReactNode; filter?: Record<string, string>;
  /** Inside another page (tabs): smaller heading. */ embedded?: boolean; headExtra?: ReactNode;
}) {
  const { base } = useTenant();
  const { tr, L, locale } = useI18n();
  const metaReq = useApi<ResourceMeta[]>(`${base}/meta`);
  const meta = metaReq.data?.find((m) => m.name === resource);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), limit: '50', ...(q && { q }), ...filter }).toString();
  const list = useApi<{ items: any[]; total: number; limit: number }>(meta ? `${base}/r/${resource}?${qs}` : null);
  const [editing, setEditing] = useState<any | null>(null);
  const act = useAction();
  const fileInput = useRef<HTMLInputElement>(null);
  const [imp, setImp] = useState<{ created: number; failed: number; errors: { row: number; message: string }[] } | null>(null);

  // Reference labels for list columns.
  const refFields = meta?.fields.filter((f) => f.type === 'ref' || f.type === 'user') ?? [];
  const [refLabels, setRefLabels] = useState<Record<string, Map<string, string>>>({});
  useEffect(() => {
    for (const f of refFields) {
      const path = f.type === 'user' ? `${base}/users/options` : `${base}/r/${f.ref}/options`;
      api<{ id: string; label: string }[]>(path).then((o) => setRefLabels((m) => ({ ...m, [f.name]: new Map(o.map((x) => [x.id, x.label])) }))).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.name, base]);

  const cols = useMemo(() => meta?.fields.filter((f) => f.list) ?? [], [meta]);
  const show = (f: FieldMeta, v: any) => {
    if (v === null || v === undefined || v === '') return '—';
    switch (f.type) {
      case 'bool': return v ? '✓' : '—';
      case 'date': return date(v, locale);
      case 'decimal': return num(v, locale);
      case 'select': return <Badge value={v} />;
      case 'ref': case 'user': return refLabels[f.name]?.get(v) ?? '…';
      default: return String(v);
    }
  };

  if (metaReq.error) return <ErrorText error={metaReq.error} />;
  if (!metaReq.data) return <p className="muted">{tr('Loading…', 'Chargement…')}</p>;
  if (!meta) return <ErrorText error={tr('Permission denied', 'Accès refusé')} />;

  const writable = meta.fields.filter((f) => f.name !== meta.numberField);
  function template() {
    downloadCsv(`${resource}-template`, writable.map((f) => L(f.label)), []); // headers only
  }
  async function importFile(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setImp(null);
    const rows = csvObjects(await file.text());
    if (!rows.length) return;
    const r = await act.run(() => api<{ created: number; failed: number; errors: { row: number; message: string }[] }>(`${base}/r/${resource}/import`, { method: 'POST', body: { rows } }));
    if (r) { setImp(r); await list.reload(); }
  }

  async function remove(row: any) {
    if (!confirm(tr('Deactivate this record? It stays in history.', 'Désactiver cet enregistrement ? Il reste dans l’historique.'))) return;
    await act.run(() => api(`${base}/r/${resource}/${row.id}`, { method: 'DELETE' }));
    await list.reload();
  }

  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.limit)) : 1;
  return (
    <>
      <div className={embedded ? 'card-head sub-head' : 'page-head'}>
        {embedded ? <h2>{L(meta.title)}</h2> : <h1>{L(meta.title)}</h1>}
        <div className="row">
          {headExtra}
          <input className="search" placeholder={tr('Search…', 'Rechercher…')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          {list.data && <CsvButton name={resource} headers={cols.map((c) => L(c.label))}
            rows={list.data.items.map((r) => cols.map((c) => (c.type === 'ref' || c.type === 'user' ? refLabels[c.name]?.get(r[c.name]) ?? '' : r[c.name])))} />}
          {meta.canWrite && <>
            <input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={importFile} />
            <button type="button" className="secondary" onClick={template}>⬇ {tr('Template', 'Modèle')}</button>
            <button type="button" className="secondary" disabled={act.busy} onClick={() => fileInput.current?.click()}>⬆ {tr('Import CSV', 'Importer CSV')}</button>
          </>}
          {meta.canWrite && <button onClick={() => setEditing({ ...filter })}>{tr('New', 'Nouveau')}</button>}
        </div>
      </div>
      <ErrorText error={list.error || act.error} />
      {imp && (
        <Card>
          <p>{imp.created > 0 ? '✅' : '⚠'} {tr('Imported', 'Importé')}: <strong>{imp.created}</strong> · {tr('Failed', 'Échecs')}: <strong>{imp.failed}</strong>
            {' '}<button className="link" onClick={() => setImp(null)}>✕</button></p>
          {imp.errors.length > 0 && (
            <ul className="muted" style={{ margin: 0, fontSize: 13 }}>
              {imp.errors.map((e, i) => <li key={i}>{tr('Row', 'Ligne')} {e.row}: {e.message}</li>)}
            </ul>
          )}
        </Card>
      )}
      <Card>
        {list.data && !list.data.items.length ? <Empty /> : (
          <div className="table-wrap">
            <table>
              <thead><tr>{cols.map((c) => <th key={c.name}>{L(c.label)}</th>)}<th /></tr></thead>
              <tbody>
                {list.data?.items.map((row) => (
                  <tr key={row.id}>
                    {cols.map((c, i) => (
                      <td key={c.name} className={c.type === 'decimal' ? 'num' : ''}>
                        {i === 0 && meta.canWrite ? <button className="link" onClick={() => setEditing(row)}>{show(c, row[c.name])}</button> : show(c, row[c.name])}
                      </td>
                    ))}
                    <td className="actions">
                      {rowActions?.(row, list.reload)}
                      {meta.canWrite && <button className="link danger" onClick={() => remove(row)}>{tr('Deactivate', 'Désactiver')}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <div className="row pager">
            <button className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</button>
            <span className="muted">{page} / {pages} · {list.data?.total}</span>
            <button className="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>›</button>
          </div>
        )}
      </Card>
      {editing && <ResourceForm meta={meta} row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void list.reload(); }} />}
    </>
  );
}

export function ResourceForm({ meta, row, onClose, onSaved }: { meta: ResourceMeta; row: any; onClose: () => void; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr, L } = useI18n();
  const act = useAction();
  const isNew = !row.id;
  const fields = meta.fields.filter((f) => f.name !== meta.numberField);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.type === 'bool') { body[f.name] = fd.get(f.name) === 'on'; continue; }
      const v = String(fd.get(f.name) ?? '').trim();
      if (v === '') { if (!isNew) body[f.name] = null; continue; }
      body[f.name] = f.type === 'int' ? Number(v) : v;
    }
    const ok = await act.run(() => api(isNew ? `${base}/r/${meta.name}` : `${base}/r/${meta.name}/${row.id}`, { method: isNew ? 'POST' : 'PATCH', body }));
    if (ok) onSaved();
  }

  const val = (f: FieldMeta) => {
    const v = row[f.name];
    if (v === null || v === undefined) return '';
    return f.type === 'date' ? String(v).slice(0, 10) : String(v);
  };
  // Resources with coordinates get a map picker; these inputs are controlled so the map and fields stay in sync.
  const hasMap = fields.some((f) => f.name === 'latitude') && fields.some((f) => f.name === 'longitude');
  const [geo, setGeo] = useState<Record<string, string>>({
    latitude: row.latitude != null ? String(row.latitude) : '',
    longitude: row.longitude != null ? String(row.longitude) : '',
    ...(fields.some((f) => f.name === 'radiusMeters') && { radiusMeters: row.radiusMeters != null ? String(row.radiusMeters) : '150' }),
  });

  return (
    <Modal title={`${isNew ? tr('New', 'Nouveau') : tr('Edit', 'Modifier')} · ${L(meta.title)}`} onClose={onClose} wide>
      <form onSubmit={submit}>
        {meta.numberField && row[meta.numberField] && <p className="muted">{row[meta.numberField]}</p>}
        <div className="grid2">
          {fields.map((f) => (
            <label key={f.name} className={f.type === 'textarea' ? 'span2' : f.type === 'bool' ? 'check' : ''}>
              {f.type === 'bool' ? <><input type="checkbox" name={f.name} defaultChecked={isNew ? true : !!row[f.name]} /> {L(f.label)}</> : <>
                {L(f.label)}{f.required && ' *'}
                {f.type === 'textarea' ? <textarea name={f.name} defaultValue={val(f)} rows={3} required={f.required} />
                  : f.type === 'select' ? (
                    <select name={f.name} defaultValue={val(f) || (isNew && f.required ? f.options?.[0] : '')} required={f.required}>
                      {!f.required && <option value="">—</option>}
                      {f.options?.map((o) => <option key={o} value={o}>{o.replace(/_/g, ' ')}</option>)}
                    </select>
                  ) : f.type === 'ref' || f.type === 'user' ? (
                    <RefSelectUncontrolled path={f.type === 'user' ? `${base}/users/options` : `${base}/r/${f.ref}/options`} name={f.name} initial={val(f)} required={f.required} />
                  ) : (
                    <input name={f.name} required={f.required}
                      {...(hasMap && f.name in geo
                        ? { value: geo[f.name], onChange: (e: ChangeEvent<HTMLInputElement>) => setGeo({ ...geo, [f.name]: e.target.value }) }
                        : { defaultValue: val(f) })}
                      type={f.type === 'date' ? 'date' : f.type === 'email' ? 'email' : f.type === 'int' ? 'number' : 'text'}
                      inputMode={f.type === 'decimal' ? 'decimal' : undefined}
                      pattern={f.type === 'decimal' ? '-?[0-9]+([.][0-9]+)?' : f.type === 'currency' ? '[A-Z]{3}' : undefined}
                      placeholder={f.type === 'currency' ? 'DJF' : undefined} />
                  )}
              </>}
            </label>
          ))}
        </div>
        {hasMap && (
          <LocationPicker lat={geo.latitude} lng={geo.longitude} radius={Number(geo.radiusMeters) || 0}
            onPick={(lat, lng) => setGeo((g) => ({ ...g, latitude: lat.toFixed(6), longitude: lng.toFixed(6) }))} />
        )}
        <ErrorText error={act.error} />
        <div className="row"><button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button><button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button></div>
      </form>
    </Modal>
  );
}

function RefSelectUncontrolled({ path, name, initial, required }: { path: string; name: string; initial: string; required?: boolean }) {
  const [v, setV] = useState(initial);
  return <RefSelect path={path} name={name} value={v} onChange={setV} required={required} />;
}

