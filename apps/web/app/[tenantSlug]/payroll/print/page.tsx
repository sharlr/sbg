'use client';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { PayslipPaper, SalaryEnvelope } from '@/components/Payroll';
import { useTenant } from '@/components/TenantShell';
import { ErrorText, useApi } from '@/components/ui';
import { EmailButton } from '@/components/EmailButton';
import { useI18n } from '@/lib/i18n';

export default function PayslipPrintPage() {
  const { base } = useTenant();
  const { tr } = useI18n();
  const router = useRouter();
  const sp = useSearchParams();
  const ids = sp.get('ids') ?? '';
  const envelopes = sp.get('mode') === 'envelopes';
  const [official, setOfficial] = useState(sp.get('official') === '1');
  const data = useApi<{ company: any; payslips: any[] }>(ids ? `${base}/payroll/print?ids=${encodeURIComponent(ids)}` : null);

  return (
    <>
      <div className="print-bar no-print">
        <label className="check"><input type="checkbox" checked={official} onChange={(e) => setOfficial(e.target.checked)} /> {tr('Official format (hide bonus)', 'Format officiel (masquer la prime)')}</label>
        <div className="row">
          <button className="secondary" onClick={() => router.back()}>✕ {tr('Close', 'Fermer')}</button>
          {ids && <EmailButton path={() => `payroll/print?ids=${encodeURIComponent(ids)}${envelopes ? '&mode=envelopes' : ''}${official ? '&official=1' : ''}`} filename="payslip.pdf" subject={tr('Payslip', 'Bulletin de paie')} />}
          <button onClick={() => window.print()}>🖨 {tr('Print / Save as PDF', 'Imprimer / PDF')}</button>
        </div>
      </div>
      <ErrorText error={data.error} />
      {data.data && (envelopes
        ? <div className="envelopes">{data.data.payslips.map((p) => <SalaryEnvelope key={p.id} p={p} company={data.data!.company} official={official} />)}</div>
        : <div className="payslips">{data.data.payslips.map((p) => <PayslipPaper key={p.id} p={p} company={data.data!.company} official={official} />)}</div>)}
    </>
  );
}
