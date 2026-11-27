'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, ErrorText, Modal, RefSelect, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function DeliveriesPage() {
  const { base, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const list = useApi<any[]>(`${base}/deliveries`);
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="page-head">
        <h1>{tr('Deliveries', 'Livraisons')}</h1>
        {can('inventory.write') && <button onClick={() => setOpen(true)}>{tr('New delivery', 'Nouvelle livraison')}</button>}
      </div>
      <p className="muted">{tr('A delivery removes stock and books the cost of goods sold. Installed quantities are recorded separately on client visits.', 'Une livraison sort le stock et comptabilise le coût des ventes. Les quantités installées sont saisies sur les visites.')}</p>
      <ErrorText error={list.error} />
      <Card>
        <table>
          <thead><tr><th>{tr('Number', 'Numéro')}</th><th>{tr('Date', 'Date')}</th><th>{tr('Client', 'Client')}</th><th>{tr('Warehouse', 'Entrepôt')}</th><th>{tr('Invoice', 'Facture')}</th><th>{tr('Lines', 'Lignes')}</th><th>{tr('Status', 'Statut')}</th></tr></thead>
          <tbody>{list.data?.map((d) => (
            <tr key={d.id}><td><Link href={href(`deliveries/${d.id}`)}>{d.number}</Link></td><td>{date(d.deliveryDate, locale)}</td><td>{d.client.legalName}</td>
              <td>{d.warehouse.code}</td><td>{d.invoice?.number ?? '—'}</td><td>{d._count.lines}</td><td><Badge value={d.status} /></td></tr>
          ))}</tbody>
        </table>
      </Card>
      {open && <DeliveryForm onClose={() => setOpen(false)} onSaved={() => { setOpen(false); void list.reload(); }} />}
    </>
  );
}

function DeliveryForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const [client, setClient] = useState('');
  const [warehouse, setWarehouse] = useState('');
  const [invoice, setInvoice] = useState('');
  const [lines, setLines] = useState([{ itemId: '', qty: '1' }]);
  const items = useApi<{ items: any[] }>(`${base}/r/items?limit=200&itemType=STOCK`);
  const invoices = useApi<any[]>(client ? `${base}/docs/invoices?clientId=${client}` : null);
  const act = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await act.run(() => api(`${base}/deliveries`, {
      method: 'POST',
      body: { clientId: client, warehouseId: warehouse, deliveryDate: f.get('deliveryDate'), ...(invoice && { invoiceId: invoice }), notes: f.get('notes') || undefined, lines },
    }));
    if (ok) onSaved();
  }
  return (
    <Modal title={tr('New delivery', 'Nouvelle livraison')} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="grid2">
          <label>{tr('Client', 'Client')}<RefSelect path={`${base}/r/clients/options`} value={client} onChange={setClient} required /></label>
          <label>{tr('From warehouse', 'Depuis l’entrepôt')}<RefSelect path={`${base}/r/warehouses/options`} value={warehouse} onChange={setWarehouse} required /></label>
          <label>{tr('Date', 'Date')}<input type="date" name="deliveryDate" defaultValue={today()} required /></label>
          <label>{tr('Related invoice (optional)', 'Facture liée (optionnel)')}
            <select value={invoice} onChange={(e) => setInvoice(e.target.value)}><option value="">—</option>
              {invoices.data?.filter((d) => d.status !== 'CANCELLED').map((d) => <option key={d.id} value={d.id}>{d.number}</option>)}</select>
          </label>
        </div>
        {lines.map((l, i) => (
          <div className="row" key={i}>
            <select value={l.itemId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, itemId: e.target.value } : x)))} required>
              <option value="">{tr('— item —', '— article —')}</option>
              {items.data?.items.map((it) => <option key={it.id} value={it.id}>{it.code} · {it.name}</option>)}
            </select>
            <input className="qty" inputMode="decimal" value={l.qty} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} required />
            <button type="button" className="link danger" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
        <button type="button" className="secondary" onClick={() => setLines([...lines, { itemId: '', qty: '1' }])}>+ {tr('Line', 'Ligne')}</button>
        <label>{tr('Notes', 'Notes')}<input name="notes" /></label>
        <ErrorText error={act.error} />
        <button disabled={act.busy}>{tr('Post delivery', 'Valider la livraison')}</button>
      </form>
    </Modal>
  );
}
