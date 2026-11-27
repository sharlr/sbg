'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const minutes = (v: any) => (v.checkOutAt ? Math.round((new Date(v.checkOutAt).getTime() - new Date(v.checkInAt).getTime()) / 60_000) : null);

export default function VisitsPage() {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const sp = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const list = useApi<any[]>(`${base}/visits${status ? `?status=${status}` : ''}`);
  const [openId, setOpenId] = useState<string | null>(sp.get('id'));

  return (
    <>
      <div className="page-head">
        <h1>{tr('Client visits', 'Visites clients')}</h1>
        <div className="row">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{tr('All', 'Toutes')}</option>
            {['IN_PROGRESS', 'SUBMITTED', 'APPROVED', 'REJECTED'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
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
                <td><Badge value={v.checkInStatus} />{v.captureMode === 'SYNCED' && <Badge value="SYNCED" />}</td><td><Badge value={v.status} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      {openId && <VisitDetail id={openId} onClose={() => { setOpenId(null); void list.reload(); }} />}
    </>
  );
}

function VisitDetail({ id, onClose }: { id: string; onClose: () => void }) {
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
              <div className="row"><button onClick={() => decide('approve')} disabled={act.busy}>{tr('Approve', 'Approuver')}</button><button className="secondary" onClick={() => decide('reject')} disabled={act.busy}>{tr('Reject', 'Rejeter')}</button></div>
            </div>
          )}
          {x.status === 'APPROVED' && <p className="muted">{tr('Approved records are final and cannot be modified.', 'Les rapports approuvés sont définitifs.')}</p>}
          <ErrorText error={act.error} />
        </>
      )}
    </Modal>
  );
}
