'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, ErrorText, Modal, RefSelect, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, num, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const minutes = (v: any) => (v.checkOutAt ? Math.round((new Date(v.checkOutAt).getTime() - new Date(v.checkInAt).getTime()) / 60_000) : null);

export default function VisitsPage() {
  const { base, ctx } = useTenant();
  const { tr, locale } = useI18n();
  const sp = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const list = useApi<any[]>(`${base}/visits${status ? `?status=${status}` : ''}`);
  const [openId, setOpenId] = useState<string | null>(sp.get('id'));
  const [manual, setManual] = useState(false);

  return (
    <>
      <div className="page-head">
        <h1>{tr('Client visits', 'Visites clients')}</h1>
        <div className="row">
          {ctx.employee && <button onClick={() => setManual(true)}>＋ {tr('Record a past visit', 'Saisir une visite passée')}</button>}
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{tr('All', 'Toutes')}</option>
            {['IN_PROGRESS', 'DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
          </select>
          {list.data && <CsvButton name="visits" headers={['Visit', 'Check-in', 'Check-out', 'Minutes', 'Client', 'Employee', 'Location check', 'Status']}
            rows={list.data.map((v) => [v.number, v.checkInAt, v.checkOutAt, minutes(v), v.client.legalName, `${v.employee.firstName} ${v.employee.lastName}`, v.checkInStatus, v.status])} />}
        </div>
      </div>
      <ErrorText error={list.error} />
      <Card>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{tr('Visit', 'Visite')}</th><th>{tr('Check-in', 'Arrivée')}</th><th>{tr('Duration', 'Durée')}</th><th>{tr('Client / site', 'Client / site')}</th><th>{tr('Employee', 'Employé')}</th><th>{tr('Location', 'Localisation')}</th><th>{tr('Status', 'Statut')}</th></tr></thead>
            <tbody>{list.data?.map((v) => (
              <tr key={v.id}>
                <td><button className="link" onClick={() => setOpenId(v.id)}>{v.number}</button></td>
                <td>{date(v.checkInAt, locale, true)}</td><td>{minutes(v) != null ? `${minutes(v)} min` : '—'}</td>
                <td>{v.client.legalName}{v.location && ` · ${v.location.label}`}</td><td>{v.employee.firstName} {v.employee.lastName}</td>
                <td><Badge value={v.checkInStatus} />{v.captureMode === 'SYNCED' && <Badge value="SYNCED" />}{v.captureMode === 'MANUAL' && <Badge value="RECORDED LATE" />}</td><td><Badge value={v.status} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      {openId && <VisitDetail id={openId} meId={ctx.employee?.id} onClose={() => { setOpenId(null); void list.reload(); }} />}
      {manual && <ManualVisitModal onClose={(saved) => { setManual(false); if (saved) void list.reload(); }} />}
    </>
  );
}

/** Add / remove materials: item from the catalogue + quantity. Used when editing a draft or recording a past visit. */
function MaterialsEditor({ rows, onChange }: { rows: { itemId: string; qty: string }[]; onChange: (r: { itemId: string; qty: string }[]) => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  return (
    <div>
      {rows.map((m, i) => (
        <div className="row" key={i}>
          <RefSelect path={`${base}/r/items/options`} value={m.itemId} onChange={(v) => onChange(rows.map((x, j) => (j === i ? { ...x, itemId: v } : x)))} />
          <input type="number" min={0} step="any" style={{ width: 110 }} value={m.qty} placeholder={tr('Qty', 'Qté')} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
          <button type="button" className="link danger" onClick={() => onChange(rows.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <button type="button" className="link" onClick={() => onChange([...rows, { itemId: '', qty: '' }])}>＋ {tr('Add material', 'Ajouter du matériel')}</button>
    </div>
  );
}

/** The visit owner fills in / edits work + materials on a not-yet-submitted visit, then submits. */
function DraftEditor({ visit, onDone, onSaved }: { visit: any; onDone: () => void; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const act = useAction();
  const [work, setWork] = useState<string>(visit.workDescription ?? '');
  const [mats, setMats] = useState<{ itemId: string; qty: string }[]>((visit.materials ?? []).map((m: any) => ({ itemId: m.itemId ?? m.item?.id ?? '', qty: String(m.qty) })));
  const materials = () => mats.filter((m) => m.itemId && Number(m.qty) > 0).map((m) => ({ itemId: m.itemId, qty: Number(m.qty) }));
  async function saveDraft() {
    if (await act.run(() => api(`${base}/visits/${visit.id}/update`, { method: 'POST', body: { workDescription: work, materials: materials() } }))) onSaved();
  }
  async function submit() {
    if (!(await act.run(() => api(`${base}/visits/${visit.id}/update`, { method: 'POST', body: { workDescription: work, materials: materials() } })))) return;
    if (await act.run(() => api(`${base}/visits/${visit.id}/submit`, { method: 'POST' }))) onDone();
  }
  return (
    <div className="card" style={{ background: 'var(--surface-2)', marginBottom: 14 }}>
      <h3>{tr('Complete this visit', 'Compléter cette visite')}</h3>
      <label>{tr('Work performed', 'Travaux réalisés')}<textarea rows={3} value={work} onChange={(e) => setWork(e.target.value)} /></label>
      <h4>{tr('Materials delivered', 'Matériel livré')}</h4>
      <MaterialsEditor rows={mats} onChange={setMats} />
      <ErrorText error={act.error} />
      <div className="row">
        <button className="secondary" onClick={saveDraft} disabled={act.busy}>{tr('Save draft', 'Enregistrer le brouillon')}</button>
        <button onClick={submit} disabled={act.busy || !visit.checkOutAt || work.trim().length < 3}>{tr('Submit for review', 'Soumettre')}</button>
      </div>
      {!visit.checkOutAt && <p className="muted small">{tr('Check out of the visit before submitting.', 'Terminez (départ) la visite avant de soumettre.')}</p>}
    </div>
  );
}

function ManualVisitModal({ onClose }: { onClose: (saved: boolean) => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const act = useAction();
  const [f, setF] = useState({ clientLocationId: '', checkInAt: `${today()}T08:00`, checkOutAt: '', workDescription: '', explanation: '' });
  const [mats, setMats] = useState<{ itemId: string; qty: string }[]>([]);
  async function save() {
    const materials = mats.filter((m) => m.itemId && Number(m.qty) > 0).map((m) => ({ itemId: m.itemId, qty: Number(m.qty) }));
    const body: any = { clientLocationId: f.clientLocationId, checkInAt: new Date(f.checkInAt).toISOString(), explanation: f.explanation, workDescription: f.workDescription || undefined, materials };
    if (f.checkOutAt) body.checkOutAt = new Date(f.checkOutAt).toISOString();
    if (await act.run(() => api(`${base}/visits/manual`, { method: 'POST', body }))) onClose(true);
  }
  return (
    <Modal title={tr('Record a past visit', 'Saisir une visite passée')} onClose={() => onClose(false)} wide>
      <p className="muted">{tr('For a visit you did but could not check in/out at the time. An explanation is required; it is stamped “recorded later”.', 'Pour une visite réalisée sans pointage sur place. Une justification est requise ; elle est marquée « saisie a posteriori ».')}</p>
      <label>{tr('Client site', 'Site client')}<RefSelect path={`${base}/r/client-locations/options`} value={f.clientLocationId} onChange={(v) => setF({ ...f, clientLocationId: v })} /></label>
      <div className="row">
        <label>{tr('Check-in', 'Arrivée')}<input type="datetime-local" value={f.checkInAt} onChange={(e) => setF({ ...f, checkInAt: e.target.value })} /></label>
        <label>{tr('Check-out (optional)', 'Départ (facultatif)')}<input type="datetime-local" value={f.checkOutAt} onChange={(e) => setF({ ...f, checkOutAt: e.target.value })} /></label>
      </div>
      <label>{tr('Work performed', 'Travaux réalisés')}<textarea rows={3} value={f.workDescription} onChange={(e) => setF({ ...f, workDescription: e.target.value })} /></label>
      <h3>{tr('Materials delivered', 'Matériel livré')}</h3>
      <MaterialsEditor rows={mats} onChange={setMats} />
      <label>{tr('Explanation (why recorded later) *', 'Justification (pourquoi saisie après) *')}<textarea rows={2} value={f.explanation} onChange={(e) => setF({ ...f, explanation: e.target.value })} /></label>
      <ErrorText error={act.error} />
      <div className="row"><button onClick={save} disabled={act.busy || !f.clientLocationId || f.explanation.trim().length < 3}>{tr('Save as draft', 'Enregistrer en brouillon')}</button><button className="secondary" onClick={() => onClose(false)}>{tr('Cancel', 'Annuler')}</button></div>
    </Modal>
  );
}

function VisitDetail({ id, meId, onClose }: { id: string; meId?: string; onClose: () => void }) {
  const { base, can, href } = useTenant();
  const { tr, locale } = useI18n();
  const v = useApi<any>(`${base}/visits/${id}`);
  const act = useAction();
  const [note, setNote] = useState('');
  const [complete, setComplete] = useState(true);
  const [warehouseId, setWarehouseId] = useState('');
  const warehouses = useApi<{ id: string; label: string }[]>(can('visits.manage') ? `${base}/r/warehouses/options` : null);
  async function issue() {
    if (await act.run(() => api(`${base}/visits/${id}/issue-materials`, { method: 'POST', body: warehouseId ? { warehouseId } : {} }))) await v.reload();
  }
  async function decide(d: 'approve' | 'reject') {
    if (await act.run(() => api(`${base}/visits/${id}/${d}`, { method: 'POST', body: { note: note || undefined, completeWorkOrder: d === 'approve' && complete, ...(d === 'approve' && warehouseId && { warehouseId }) } }))) onClose();
  }
  async function unlock() {
    if (await act.run(() => api(`${base}/visits/${id}/unlock`, { method: 'POST' }))) onClose();
  }
  const x = v.data;
  const warehousePick = <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}><option value="">{tr('Main warehouse', 'Entrepôt principal')}</option>{warehouses.data?.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}</select>;
  const osm = (lat: any, lng: any) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
  return (
    <Modal title={`${tr('Visit', 'Visite')} ${x?.number ?? ''}`} onClose={onClose} wide>
      {!x ? <ErrorText error={v.error} /> : (
        <>
          <p><strong>{x.client.legalName}</strong>{x.location && ` · ${x.location.label}`} · {x.employee.firstName} {x.employee.lastName} <Badge value={x.status} /></p>
          {x.workOrder && <p>{tr('Work order', 'Ordre')}: {x.workOrder.number} · {x.workOrder.title}</p>}
          <div className="grid2">
            <div>
              <h3>{tr('Check-in', 'Arrivée')}</h3>
              <p>{tr('Server', 'Serveur')}: {date(x.checkInAt, locale, true)}<br />{tr('Device', 'Appareil')}: {date(x.checkInDeviceAt, locale, true)}</p>
              <p><Badge value={x.checkInStatus} /> {x.checkInDistance != null && `${num(x.checkInDistance, locale)} m`} {x.checkInAccuracy != null && `(±${num(x.checkInAccuracy, locale)} m)`}</p>
              {x.checkInLat != null && <a href={osm(x.checkInLat, x.checkInLng)} target="_blank" rel="noreferrer">{tr('Show on map', 'Voir sur la carte')}</a>}
              {x.explanation && <p className="warn">{tr('Explanation', 'Justification')}: {x.explanation}</p>}
            </div>
            <div>
              <h3>{tr('Check-out', 'Départ')}</h3>
              {x.checkOutAt ? <>
                <p>{date(x.checkOutAt, locale, true)} · {minutes(x)} min</p>
                <p><Badge value={x.checkOutStatus} /></p>
                {x.checkOutLat != null && <a href={osm(x.checkOutLat, x.checkOutLng)} target="_blank" rel="noreferrer">{tr('Show on map', 'Voir sur la carte')}</a>}
              </> : <p className="muted">{tr('In progress', 'En cours')}</p>}
            </div>
          </div>
          {meId && x.employee.id === meId && ['DRAFT', 'IN_PROGRESS'].includes(x.status) && <DraftEditor visit={x} onDone={onClose} onSaved={() => v.reload()} />}
          {x.workDescription && <><h3>{tr('Work performed', 'Travaux réalisés')}</h3><p className="pre">{x.workDescription}</p></>}
          {x.materials.length > 0 && <>
            <h3>{tr('Materials installed', 'Matériel installé')}</h3>
            <ul>{x.materials.map((m: any) => <li key={m.id}>{m.item.code} · {m.item.name}: {num(m.qty, locale)} {m.item.unit}</li>)}</ul>
            {x.delivery
              ? <p>📦 {tr('Taken out of stock by delivery note', 'Sortis du stock par le bon de livraison')} <Link href={href(`deliveries/${x.delivery.id}`)}>{x.delivery.number}</Link> <Badge value={x.delivery.status} /></p>
              : x.status === 'APPROVED' && can('visits.manage') && (
                <div className="row">
                  <span className="muted small">{tr('Not yet taken out of stock.', 'Pas encore sortis du stock.')}</span>
                  {warehousePick}
                  <button className="secondary" onClick={issue} disabled={act.busy}>📦 {tr('Issue materials from stock', 'Sortir le matériel du stock')}</button>
                </div>
              )}
          </>}
          {x.signatureData && <><h3>{tr('Client signature', 'Signature client')} {x.signedBy && `· ${x.signedBy}`}</h3><img src={x.signatureData} alt="signature" className="signature-img" /></>}
          {x.reviewNote && <p className="muted">{tr('Review note', 'Commentaire')}: {x.reviewNote}</p>}
          {x.status === 'SUBMITTED' && can('visits.manage') && (
            <div>
              <label>{tr('Review note', 'Commentaire')}<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
              {x.workOrder && <label className="check"><input type="checkbox" checked={complete} onChange={(e) => setComplete(e.target.checked)} /> {tr('Mark work order completed', 'Clôturer l’ordre d’intervention')}</label>}
              {x.materials.length > 0 && <label>{tr('Materials taken from', 'Matériel sorti de')} {warehousePick}<span className="muted small">{tr('On approval, materials the client did not already have from earlier deliveries leave this warehouse (delivery note).', 'À l’approbation, le matériel que le client n’avait pas déjà reçu sort de cet entrepôt (bon de livraison).')}</span></label>}
              <div className="row">
                <button onClick={() => decide('approve')} disabled={act.busy}>{tr('Approve', 'Approuver')}</button>
                <button className="secondary" onClick={() => decide('reject')} disabled={act.busy}>{tr('Reject', 'Rejeter')}</button>
                <button className="secondary" onClick={unlock} disabled={act.busy}>🔓 {tr('Unlock for edits', 'Déverrouiller')}</button>
              </div>
            </div>
          )}
          {x.status === 'APPROVED' && <p className="muted">{tr('Approved records are final and cannot be modified.', 'Les rapports approuvés sont définitifs.')}</p>}
          <ErrorText error={act.error} />
        </>
      )}
    </Modal>
  );
}
