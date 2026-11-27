'use client';
import Link from 'next/link';
import { useState } from 'react';
import { BarChart, LineChart } from '@/components/Charts';
import { Icon } from '@/components/Icon';
import { useTenant } from '@/components/TenantShell';
import { AttendanceOverview } from '@/components/AttendanceOverview';
import { ErrorText, useApi } from '@/components/ui';
import { dayMonth, money } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthRange = (offset: number) => {
  const n = new Date();
  const start = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + offset, 1));
  const end = offset === 0 ? new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())) : new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + offset + 1, 0));
  return { from: iso(start), to: iso(end) };
};

type Kpi = [key: string, en: string, fr: string, icon: string, tone: string, link: string];
const FIN: Kpi[] = [
  ['sales', 'Sales', 'Ventes', 'receipt', 'navy', 'docs/invoices'],
  ['receipts', 'Net receipts', 'Encaissements', 'wallet', 'teal', 'payments'],
  ['netCash', 'Net cash', 'Trésorerie nette', 'coins', 'teal', 'banking'],
  ['expenses', 'Expenses', 'Charges', 'card', 'gold', 'expenses'],
  ['supplierPayments', 'Paid to suppliers', 'Payé aux fournisseurs', 'cart', 'gold', 'payments'],
  ['owedToSuppliers', 'Owed to suppliers', 'Dû aux fournisseurs', 'doc', 'red', 'reports/ap-aging'],
  ['owedByClients', 'Owed by clients', 'Dû par les clients', 'users', 'red', 'reports/ar-aging'],
];
const OPS: Kpi[] = [
  ['openWorkOrders', 'Open work orders', 'Interventions ouvertes', 'truck', 'navy', 'r/work-orders'],
  ['visitsToday', 'Visits today', 'Visites du jour', 'map', 'teal', 'visits'],
  ['visitsPendingReview', 'Visits to review', 'Visites à valider', 'clock', 'gold', 'visits?status=SUBMITTED'],
  ['employeesWorkingNow', 'Working now', 'En poste', 'briefcase', 'teal', 'attendance'],
  ['lowStockItems', 'Items below minimum', 'Sous le stock minimum', 'box', 'red', 'stock'],
  ['activeClients', 'Active clients', 'Clients actifs', 'users', 'navy', 'r/clients'],
];

export default function DashboardPage() {
  const { base, ctx, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const [range, setRange] = useState(monthRange(0));
  const { data, error } = useApi<any>(`${base}/dashboard?from=${range.from}&to=${range.to}`);
  const cur = data?.baseCurrency ?? ctx.company?.baseCurrency;
  const fmt = (v: unknown) => money(v, cur, locale, false);
  const hour = new Date().getHours();
  const greet = hour < 12 ? tr('Good morning', 'Bonjour') : hour < 18 ? tr('Good afternoon', 'Bon après-midi') : tr('Good evening', 'Bonsoir');
  const first = ctx.user.name.split(' ')[0];
  const fin = data?.financial;
  const day = (d: string) => dayMonth(d, locale);

  return (
    <>
      <h1 className="greet">{greet} <span className="accent">{first}</span>!</h1>
      <div className="section-head">
        <h2>{tr('Business overview', 'Vue d’ensemble')}</h2>
        <p className="muted">{fin
          ? tr(`Snapshot of the last ${fin.days} days · amounts in ${cur}`, `Synthèse des ${fin.days} derniers jours · montants en ${cur}`)
          : tr('Your operational snapshot', 'Votre synthèse opérationnelle')}</p>
      </div>

      {can('reports.financial', 'attendance.manage') && (
        <div className="card filter-bar">
          <label>{tr('From', 'Du')}<input type="date" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
          <label>{tr('To', 'Au')}<input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
          <div className="row">
            <button className="ghost" onClick={() => setRange(monthRange(0))}>{tr('This month', 'Ce mois')}</button>
            <button className="ghost" onClick={() => setRange(monthRange(-1))}>{tr('Last month', 'Mois dernier')}</button>
            <button className="ghost" onClick={() => setRange({ from: `${new Date().getFullYear()}-01-01`, to: iso(new Date()) })}>{tr('This year', 'Cette année')}</button>
          </div>
        </div>
      )}
      <ErrorText error={error} />
      {can('attendance.manage') && <AttendanceOverview from={range.from} to={range.to} />}

      {fin && (
        <div className="stat-grid">
          {FIN.map(([k, en, fr, icon, tone, link]) => (
            <Link key={k} href={href(link)} className={`stat ${tone}`}>
              <div className="stat-head"><span>{tr(en, fr)}</span><Icon name={icon} size={18} /></div>
              <div className="stat-value">{fmt(fin[k])}</div>
              {k === 'sales' && <div className="stat-foot">{tr(`${fin.daysWithSales} days with sales`, `${fin.daysWithSales} jours avec ventes`)}</div>}
              {k === 'owedByClients' && fin.overdueInvoices > 0 && <div className="stat-foot warn-text">{fin.overdueInvoices} {tr('overdue', 'en retard')}</div>}
            </Link>
          ))}
          {fin.invoicesPendingApproval > 0 && (
            <Link href={href('docs/invoices?status=PENDING_APPROVAL')} className="stat gold">
              <div className="stat-head"><span>{tr('Invoices to approve', 'Factures à approuver')}</span><Icon name="clock" size={18} /></div>
              <div className="stat-value">{fin.invoicesPendingApproval}</div>
            </Link>
          )}
        </div>
      )}

      {fin && (
        <div className="chart-grid">
          <section className="card">
            <h3 className="card-title">{tr('Daily sales trend', 'Évolution des ventes')} <span className="muted">({cur})</span></h3>
            <LineChart label={tr('Daily sales', 'Ventes journalières')} points={fin.dailySales.map((d: any) => ({ x: day(d.day), y: Number(d.value) }))} format={(v) => money(v, cur, locale)} />
          </section>
          <section className="card">
            <h3 className="card-title">{tr('Sales by client', 'Ventes par client')} <span className="muted">({cur})</span></h3>
            {fin.topClients.length
              ? <BarChart label={tr('Top clients', 'Meilleurs clients')} bars={fin.topClients.map((c: any) => ({ label: c.name, value: Number(c.value) }))} format={fmt} />
              : <p className="muted">{tr('No sales in this period.', 'Aucune vente sur la période.')}</p>}
          </section>
        </div>
      )}

      {data && Object.keys(data.operational).length > 0 && (
        <>
          <div className="section-head"><h2>{tr('Operations', 'Opérations')}</h2><p className="muted">{tr('Live, as of now', 'En temps réel')}</p></div>
          <div className="stat-grid">
            {OPS.filter(([k]) => k in data.operational).map(([k, en, fr, icon, tone, link]) => (
              <Link key={k} href={href(link)} className={`stat ${tone}`}>
                <div className="stat-head"><span>{tr(en, fr)}</span><Icon name={icon} size={18} /></div>
                <div className="stat-value">{data.operational[k]}</div>
              </Link>
            ))}
          </div>
        </>
      )}
      {ctx.employee && can('attendance.self', 'visits.self') && (
        <Link className="button" href={href('m')}><Icon name="clock" size={16} /> {tr('Open my work', 'Mon travail')}</Link>
      )}
    </>
  );
}
