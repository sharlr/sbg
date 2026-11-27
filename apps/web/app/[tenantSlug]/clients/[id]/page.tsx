'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ClientIt } from '@/components/ClientIt';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, Empty, ErrorText, useApi } from '@/components/ui';
import { date, money, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

/** Client 360°: everything purchased, delivered, installed, maintained, invoiced, received and earned (spec §1, §11.1). */
export default function ClientHistoryPage() {
  const { id } = useParams<{ id: string }>();
  const { base, href, ctx, can } = useTenant();
  const { tr, locale } = useI18n();
  const { data: h, error } = useApi<any>(`${base}/clients/${id}/history`);
  const cur = ctx.company?.baseCurrency;
  if (!h) return <ErrorText error={error} />;
  const c = h.client;
  const f = h.finance;

  return (
    <>
      <div className="page-head">
        <h1>{c.legalName} <Badge value={c.status} /></h1>
        <Link href={href('r/clients')}>{tr('All clients', 'Tous les clients')}</Link>
      </div>
      <div className="kpis">
        <div className="kpi"><span className="kpi-value">{h.totals.visits}</span><span className="kpi-label">{tr('Visits', 'Visites')}</span></div>
        <div className="kpi"><span className="kpi-value">{num(h.totals.approvedHours, locale)} h</span><span className="kpi-label">{tr('Approved service hours', 'Heures de service approuvées')}</span></div>
        {f && <>
          <div className="kpi"><span className="kpi-value">{money(f.revenue, cur, locale)}</span><span className="kpi-label">{tr('Revenue (excl. tax)', 'CA HT')}</span></div>
          <div className="kpi"><span className="kpi-value">{money(f.outstanding, cur, locale)}</span><span className="kpi-label">{tr('Outstanding balance', 'Solde dû')}</span></div>
          <div className="kpi"><span className="kpi-value">{money(f.materialCost, cur, locale)}</span><span className="kpi-label">{tr('Material cost', 'Coût matériel')}</span></div>
          <div className="kpi"><span className="kpi-value">{money(f.estimatedContribution, cur, locale)}</span><span className="kpi-label">{tr('Est. contribution', 'Contribution estimée')}</span></div>
        </>}
      </div>
      <div className="grid2">
        <Card title={tr('Details', 'Coordonnées')}>
          <p>{c.contactPerson}<br />{c.phone} · {c.email}<br />{c.address} {c.city} {c.country}</p>
          <p className="muted">{tr('Payment terms', 'Délai de paiement')}: {c.paymentTermsDays} {tr('days', 'jours')} · {c.currencyCode}</p>
          {h.contacts.map((x: any) => <p key={x.id}>{x.name} ({x.role}) · {x.phone} · {x.email}</p>)}
        </Card>
        <Card title={tr('Sites (GPS)', 'Sites (GPS)')}>
          {h.locations.length ? <ul>{h.locations.map((l: any) => (
            <li key={l.id}>{l.label} · <a href={`https://www.openstreetmap.org/?mlat=${l.latitude}&mlon=${l.longitude}#map=17/${l.latitude}/${l.longitude}`} target="_blank" rel="noreferrer">{Number(l.latitude).toFixed(5)}, {Number(l.longitude).toFixed(5)}</a> · {l.radiusMeters} m</li>
          ))}</ul> : <Empty />}
        </Card>
      </div>
      <Card title={tr('Materials: delivered vs installed', 'Matériel : livré vs installé')}>
        {h.materials.length ? (
          <table>
            <thead><tr><th>{tr('Item', 'Article')}</th><th className="num">{tr('Delivered', 'Livré')}</th><th className="num">{tr('Installed', 'Installé')}</th><th className="num">{tr('Remaining with client', 'Reste chez le client')}</th>{f && <th className="num">{tr('Cost', 'Coût')}</th>}</tr></thead>
            <tbody>{h.materials.map((m: any) => (
              <tr key={m.code}><td>{m.code} · {m.name}</td><td className="num">{num(m.delivered, locale)}</td><td className="num">{num(m.installed, locale)}</td>
                <td className="num"><strong>{num(m.remaining, locale)}</strong></td>{f && <td className="num">{money(m.cost, cur, locale)}</td>}</tr>
            ))}</tbody>
          </table>
        ) : <Empty />}
      </Card>
      {(can('clientit.read') || can('credentials.read')) && <ClientIt clientId={id} />}
      <Card title={tr('Service visits', 'Visites d’intervention')}>
        {h.visits.length ? (
          <div className="table-wrap"><table>
            <thead><tr><th>{tr('Date', 'Date')}</th><th>{tr('Employee', 'Employé')}</th><th>{tr('Work order', 'Ordre')}</th><th>{tr('Work done', 'Travaux')}</th><th className="num">{tr('Hours', 'Heures')}</th><th>{tr('Status', 'Statut')}</th></tr></thead>
            <tbody>{h.visits.map((v: any) => (
              <tr key={v.id}><td><Link href={href(`visits?id=${v.id}`)}>{date(v.checkInAt, locale, true)}</Link></td><td>{v.employee.firstName} {v.employee.lastName}</td>
                <td>{v.workOrder ? `${v.workOrder.number} · ${v.workOrder.title}` : '—'}</td><td className="clip">{v.workDescription ?? '—'}</td>
                <td className="num">{v.hours}</td><td><Badge value={v.status} /></td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty />}
      </Card>
      <div className="grid2">
        <Card title={tr('Work orders', 'Ordres d’intervention')}>
          {h.workOrders.length ? <ul>{h.workOrders.map((w: any) => <li key={w.id}>{w.number} · {w.title} <Badge value={w.status} /></li>)}</ul> : <Empty />}
        </Card>
        <Card title={tr('Support contracts', 'Contrats de support')}>
          {h.contracts.length ? <ul>{h.contracts.map((k: any) => <li key={k.id}>{k.title} · {money(k.amount, k.currencyCode, locale)} / {k.billingFrequency} <Badge value={k.status} /></li>)}</ul> : <Empty />}
        </Card>
      </div>
      {f && (
        <div className="grid2">
          <Card title={tr('Invoices', 'Factures')}>
            <table>
              <tbody>{f.invoices.map((i: any) => (
                <tr key={i.id}><td><Link href={href(`docs/invoices/${i.id}`)}>{i.number}</Link></td><td>{date(i.docDate, locale)}</td><td className="num">{money(i.total, i.currencyCode, locale)}</td><td className="num">{money(i.balance, i.currencyCode, locale)}</td><td><Badge value={i.status} /></td></tr>
              ))}</tbody>
            </table>
          </Card>
          <Card title={tr('Payments', 'Règlements')}>
            <table>
              <tbody>{f.payments.map((p: any) => (
                <tr key={p.id}><td><Link href={href(`payments?id=${p.id}`)}>{p.number}</Link></td><td>{date(p.paymentDate, locale)}</td><td className="num">{money(p.amount, p.currencyCode, locale)}</td><td><Badge value={p.status} /></td></tr>
              ))}</tbody>
            </table>
          </Card>
        </div>
      )}
      {f && <p className="muted">{tr('Contribution is an operational estimate (revenue − material cost − approved hours × hourly cost), not accounting profit.', 'La contribution est une estimation opérationnelle (CA − matériel − heures approuvées × coût horaire), pas le résultat comptable.')}</p>}
    </>
  );
}
