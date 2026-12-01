'use client';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { sourceHref, useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, ErrorText, PrintButton, RefSelect, useApi } from '@/components/ui';
import { EmailButton } from '@/components/EmailButton';
import { date, money, num, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Report { title: [string, string]; columns: { key: string; label: [string, string]; type?: string }[]; rows: any[]; totals?: Record<string, unknown>; note?: [string, string] }

/** One renderer for every report: date filters, party/account pickers, totals, CSV, print, drill-down. */
export default function ReportPage() {
  const { name } = useParams<{ name: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const { base, href, ctx } = useTenant();
  const { tr, L, locale } = useI18n();
  const yearStart = `${new Date().getFullYear()}-01-01`;
  const params = {
    from: sp.get('from') ?? yearStart, to: sp.get('to') ?? today(),
    ...(sp.get('accountId') && { accountId: sp.get('accountId')! }), ...(sp.get('clientId') && { clientId: sp.get('clientId')! }),
    ...(sp.get('supplierId') && { supplierId: sp.get('supplierId')! }),
  };
  const asOf = ['balance-sheet', 'ar-aging', 'ap-aging'].includes(name);
  const qs = new URLSearchParams(asOf ? { asOf: params.to } : params).toString();
  const { data, error } = useApi<Report>(`${base}/reports/${name}?${qs}`);
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp.toString());
    if (v) n.set(k, v); else n.delete(k);
    router.replace(`?${n}`);
  };
  const cur = ctx.company?.baseCurrency;
  const cell = (type: string | undefined, v: any) =>
    type === 'money' ? money(v, cur, locale) : type === 'number' ? num(v, locale) : type === 'date' ? date(v, locale) : type === 'badge' ? <Badge value={v} /> : v ?? '—';

  return (
    <>
      <div className="page-head no-print">
        <h1>{data ? L(data.title) : '…'}</h1>
        <div className="row">
          {!asOf && <label className="inline">{tr('From', 'Du')}<input type="date" value={params.from} onChange={(e) => set('from', e.target.value)} /></label>}
          <label className="inline">{asOf ? tr('As of', 'Au') : tr('To', 'Au')}<input type="date" value={params.to} onChange={(e) => set('to', e.target.value)} /></label>
          {name === 'ledger' && <RefSelect path={`${base}/r/accounts/options`} value={params.accountId} onChange={(v) => set('accountId', v)} placeholder={tr('— account —', '— compte —')} />}
          {name === 'customer-ledger' && <RefSelect path={`${base}/r/clients/options`} value={params.clientId} onChange={(v) => set('clientId', v)} />}
          {name === 'supplier-ledger' && <RefSelect path={`${base}/r/suppliers/options`} value={params.supplierId} onChange={(v) => set('supplierId', v)} />}
          {data && <CsvButton name={name} headers={data.columns.map((c) => L(c.label))} rows={data.rows.map((r) => data.columns.map((c) => r[c.key]))} />}
          {data && <EmailButton path={() => `reports/${name}?${qs}`} filename={`${name}.pdf`} subject={L(data.title)} />}
          <PrintButton />
          <Link href={href('reports')}>{tr('All reports', 'Tous les rapports')}</Link>
        </div>
      </div>
      <ErrorText error={error} />
      {data && (
        <Card>
          <h2 className="print-only">{L(data.title)} · {asOf ? params.to : `${params.from} → ${params.to}`}</h2>
          <div className="table-wrap">
            <table>
              <thead><tr>{data.columns.map((c) => <th key={c.key} className={['money', 'number'].includes(c.type ?? '') ? 'num' : ''}>{L(c.label)}</th>)}</tr></thead>
              <tbody>
                {data.rows.map((r, i) => {
                  const link = r._drill?.report === 'ledger' ? href(`reports/ledger?accountId=${r._drill.accountId}&from=${params.from}&to=${params.to}`)
                    : r._drill?.client ? href(`clients/${r._drill.client}`) : sourceHref(href, r._source);
                  return (
                    <tr key={i}>
                      {data.columns.map((c, j) => (
                        <td key={c.key} className={['money', 'number'].includes(c.type ?? '') ? 'num' : ''}>
                          {j === 0 && link ? <Link href={link}>{cell(c.type, r[c.key])}</Link> : cell(c.type, r[c.key])}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!data.rows.length && <p className="muted">{tr('No data for this period.', 'Aucune donnée pour cette période.')}</p>}
          {data.totals && (
            <dl className="totals">
              {Object.entries(data.totals).map(([k, v]) => <div key={k}><dt>{k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ')}</dt><dd>{money(v, cur, locale)}</dd></div>)}
            </dl>
          )}
          {data.note && <p className="muted">{L(data.note)}</p>}
        </Card>
      )}
    </>
  );
}
