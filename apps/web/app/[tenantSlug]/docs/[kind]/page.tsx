'use client';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, Empty, ErrorText, useApi } from '@/components/ui';
import { date, money } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const KIND_TITLES: Record<string, [string, string]> = {
  quotations: ['Quotations', 'Devis'], invoices: ['Customer invoices', 'Factures clients'], purchases: ['Supplier bills', 'Factures fournisseurs'],
};

export default function DocsListPage() {
  const { kind } = useParams<{ kind: string }>();
  const sp = useSearchParams();
  const { base, href, can } = useTenant();
  const { tr, L, locale } = useI18n();
  const [status, setStatus] = useState(sp.get('status') ?? '');
  const [q, setQ] = useState('');
  const overdue = sp.get('overdue') === 'true';
  const qs = new URLSearchParams({ ...(status && { status }), ...(q && { q }), ...(overdue && { overdue: 'true' }) }).toString();
  const { data, error } = useApi<any[]>(`${base}/docs/${kind}?${qs}`);
  const isPurchase = kind === 'purchases';
  const canWrite = can(isPurchase ? 'purchasing.write' : 'sales.write');
  const statuses = kind === 'quotations' ? ['DRAFT', 'APPROVED', 'SENT', 'ACCEPTED', 'REJECTED', 'CONVERTED', 'CANCELLED']
    : kind === 'invoices' ? ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_PAID', 'PAID', 'CANCELLED']
      : ['DRAFT', 'POSTED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'];

  return (
    <>
      <div className="page-head">
        <h1>{L(KIND_TITLES[kind])}{overdue && ` · ${tr('overdue', 'en retard')}`}</h1>
        <div className="row">
          <input className="search" placeholder={tr('Number / reference', 'Numéro / référence')} value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{tr('All statuses', 'Tous les statuts')}</option>
            {statuses.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
          </select>
          {data && <CsvButton name={kind} headers={['Number', 'Date', 'Party', 'Status', 'Currency', 'Total', 'Balance']}
            rows={data.map((d) => [d.number, String(d.docDate).slice(0, 10), d.client?.legalName ?? d.supplier?.name, d.status, d.currencyCode, d.total, d.balance])} />}
          {canWrite && <Link className="button" href={href(`docs/${kind}/new`)}>{tr('New', 'Nouveau')}</Link>}
        </div>
      </div>
      <ErrorText error={error} />
      <Card>
        {data && !data.length ? <Empty /> : (
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th>{tr('Number', 'Numéro')}</th><th>{tr('Date', 'Date')}</th><th>{isPurchase ? tr('Supplier', 'Fournisseur') : tr('Client', 'Client')}</th>
                {kind === 'invoices' && <th>{tr('Type', 'Type')}</th>}<th>{tr('Status', 'Statut')}</th><th className="num">{tr('Total', 'Total')}</th>
                {kind !== 'quotations' && <th className="num">{tr('Balance', 'Reste dû')}</th>}<th>{tr('Due', 'Échéance')}</th>
              </tr></thead>
              <tbody>
                {data?.map((d) => (
                  <tr key={d.id}>
                    <td><Link href={href(`docs/${kind}/${d.id}`)}>{d.number}</Link></td>
                    <td>{date(d.docDate, locale)}</td>
                    <td>{d.client?.legalName ?? d.supplier?.name}</td>
                    {kind === 'invoices' && <td><Badge value={d.invoiceType} /></td>}
                    <td><Badge value={d.status} />{d.overdue && <Badge value="OVERDUE" />}</td>
                    <td className="num">{money(d.total, d.currencyCode, locale)}</td>
                    {kind !== 'quotations' && <td className="num">{money(d.balance, d.currencyCode, locale)}</td>}
                    <td>{date(d.dueDate, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
