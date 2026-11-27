'use client';
import Link from 'next/link';
import { useTenant } from '@/components/TenantShell';
import { Card } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

const FINANCIAL: [string, string, string][] = [
  ['profit-loss', 'Profit and loss', 'Compte de résultat'], ['balance-sheet', 'Balance sheet', 'Bilan'], ['trial-balance', 'Trial balance', 'Balance générale'],
  ['ledger', 'General ledger / bank & cash book', 'Grand livre / livre de banque & caisse'], ['cash-flow', 'Cash flow', 'Flux de trésorerie'],
  ['ar-aging', 'Receivables aging', 'Balance âgée clients'], ['ap-aging', 'Payables aging', 'Balance âgée fournisseurs'],
  ['customer-ledger', 'Customer ledger', 'Grand livre client'], ['supplier-ledger', 'Supplier ledger', 'Grand livre fournisseur'],
  ['tax', 'Tax report (VAT)', 'Déclaration de TVA'], ['cogs', 'Cost of goods sold', 'Coût des ventes'], ['gross-profit', 'Gross profit by product', 'Marge brute par produit'],
  ['client-profitability', 'Client profitability', 'Rentabilité client'],
];
const OPERATIONAL: [string, string, string][] = [
  ['employees', 'Employee report (attendance, hours, visits)', 'Rapport employés (présence, heures, visites)'], ['visits', 'Visit report', 'Rapport des visites'],
  ['inventory-valuation', 'Inventory valuation', 'Valorisation du stock'], ['suppliers', 'Supplier report', 'Rapport fournisseurs'],
];

export default function ReportsIndex() {
  const { href, can } = useTenant();
  const { tr } = useI18n();
  const list = (items: [string, string, string][]) => <ul className="link-list">{items.map(([k, en, fr]) => <li key={k}><Link href={href(`reports/${k}`)}>{tr(en, fr)}</Link></li>)}</ul>;
  return (
    <>
      <h1>{tr('Reports', 'Rapports')}</h1>
      <div className="grid2">
        {can('reports.financial') && <Card title={tr('Financial', 'Financiers')}>{list(FINANCIAL)}</Card>}
        {can('reports.operational', 'reports.financial') && <Card title={tr('Operational', 'Opérationnels')}>{list(OPERATIONAL)}</Card>}
      </div>
    </>
  );
}
