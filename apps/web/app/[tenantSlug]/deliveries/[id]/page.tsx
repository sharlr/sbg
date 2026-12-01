'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTenant } from '@/components/TenantShell';
import { Badge, ErrorText, PrintButton, useAction, useApi } from '@/components/ui';
import { EmailButton } from '@/components/EmailButton';
import { api } from '@/lib/api';
import { date, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function DeliveryNotePage() {
  const { id } = useParams<{ id: string }>();
  const { base, href, can, ctx } = useTenant();
  const { tr, locale } = useI18n();
  const d = useApi<any>(`${base}/deliveries/${id}`);
  const act = useAction();
  if (!d.data) return <ErrorText error={d.error} />;
  const n = d.data;
  async function cancel() {
    if (!confirm(tr('Cancel this delivery? Stock returns to the warehouse and the cost entry is reversed.', 'Annuler cette livraison ? Le stock revient et l’écriture est extournée.'))) return;
    if (await act.run(() => api(`${base}/deliveries/${id}/cancel`, { method: 'POST' }))) await d.reload();
  }
  return (
    <>
      <div className="page-head no-print">
        <h1>{tr('Delivery note', 'Bon de livraison')} {n.number} <Badge value={n.status} /></h1>
        <div className="row">
          <Link href={href('deliveries')}>{tr('Back', 'Retour')}</Link>
          {n.status === 'POSTED' && can('inventory.write') && <button className="secondary" onClick={cancel}>{tr('Cancel', 'Annuler')}</button>}
          <EmailButton path={`deliveries/${id}`} filename={`${n.number}.pdf`} subject={`${tr('Delivery note', 'Bon de livraison')} ${n.number}`} to={n.client?.email ?? ''} />
          <PrintButton />
        </div>
      </div>
      <ErrorText error={act.error} />
      <article className="card printable">
        <div className="doc-head">
          <div><h2>{ctx.company?.displayName}</h2><p className="muted">{ctx.company?.address}</p></div>
          <div className="right"><h2>{tr('Delivery note', 'Bon de livraison')} {n.number}</h2><p>{date(n.deliveryDate, locale)}<br />{n.invoice && `${tr('Invoice', 'Facture')}: ${n.invoice.number}`}</p></div>
        </div>
        <div className="party"><strong>{n.client.legalName}</strong><br />{n.client.address} {n.client.city}</div>
        <table>
          <thead><tr><th>{tr('Item', 'Article')}</th><th>{tr('Description', 'Désignation')}</th><th className="num">{tr('Qty', 'Qté')}</th></tr></thead>
          <tbody>{n.lines.map((l: any) => <tr key={l.id}><td>{l.item.code}</td><td>{l.item.name}</td><td className="num">{num(l.qty, locale)} {l.item.unit}</td></tr>)}</tbody>
        </table>
        {n.notes && <p>{n.notes}</p>}
        <div className="signatures"><div>{tr('Delivered by', 'Livré par')}</div><div>{tr('Received by (name, signature)', 'Reçu par (nom, signature)')}</div></div>
      </article>
    </>
  );
}
