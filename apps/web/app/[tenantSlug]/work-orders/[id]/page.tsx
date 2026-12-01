'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, ErrorText, PrintButton, useApi } from '@/components/ui';
import { EmailButton } from '@/components/EmailButton';
import { date, dateTime, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

/** Printable work-order completion sheet: the client signs it to confirm the work was done. */
export default function WorkOrderSheetPage() {
  const { id } = useParams<{ id: string }>();
  const { base, href } = useTenant();
  const { tr, locale } = useI18n();
  const w = useApi<any>(`${base}/work-orders/${id}/completion`);
  const [variant, setVariant] = useState<'standard' | 'alternate'>('standard');
  if (!w.data) return <ErrorText error={w.error} />;
  const o = w.data;
  // The alternate format swaps in the secondary logo, name and contacts (each falls back to the main one) — same rule as invoices/quotes.
  const b = o.company ?? {};
  const hasAlt = !!(b.altCompanyName || b.altLogoData);
  const co = variant === 'alternate'
    ? { logoData: b.altLogoData ?? null, displayName: b.altCompanyName || b.displayName, address: b.altAddress || b.address, phone: b.altPhone || b.phone, email: b.altEmail || b.email }
    : { logoData: b.logoData ?? null, displayName: b.displayName, address: b.address, phone: b.phone, email: b.email };

  const assignees = (o.assignments ?? []).map((a: any) => `${a.employee.firstName} ${a.employee.lastName}`).join(', ');
  const technicians = [...new Set((o.visits ?? []).map((v: any) => `${v.employee.firstName} ${v.employee.lastName}`))].join(', ') || assignees;
  const completedDesc = (o.visits ?? []).map((v: any) => v.workDescription).filter(Boolean).join('\n');
  const incomplete = (o.visits ?? []).map((v: any) => v.explanation).filter(Boolean).join('\n');
  const completedAt = (o.visits ?? []).map((v: any) => v.checkOutAt).filter(Boolean).sort().at(-1) ?? null;
  const signature = (o.visits ?? []).map((v: any) => ({ data: v.signatureData, by: v.signedBy })).find((s: any) => s.data);

  // Materials used, summed per item across every visit on this order.
  const mats = new Map<string, { code: string; name: string; unit: string; qty: number }>();
  for (const v of o.visits ?? []) for (const m of v.materials ?? []) {
    const k = m.item.code || m.item.name;
    const e = mats.get(k) ?? { code: m.item.code, name: m.item.name, unit: m.item.unit, qty: 0 };
    e.qty += Number(m.qty);
    mats.set(k, e);
  }
  const materials = [...mats.values()];
  const loc = [o.location?.label, o.location?.address].filter(Boolean).join(' — ');

  return (
    <>
      <div className="page-head no-print">
        <h1>{tr('Work order', "Ordre d'intervention")} {o.number} <Badge value={o.status} /></h1>
        <div className="row">
          <Link href={href('r/work-orders')}>{tr('Back', 'Retour')}</Link>
          {hasAlt && (
            <select value={variant} onChange={(e) => setVariant(e.target.value as 'standard' | 'alternate')} aria-label={tr('Print format', 'Format d’impression')}>
              <option value="standard">{tr('Format', 'Format')}: {b.displayName}</option>
              <option value="alternate">{tr('Format', 'Format')}: {b.altCompanyName || tr('Secondary', 'Secondaire')}</option>
            </select>
          )}
          <EmailButton path={`work-orders/${id}`} filename={`${o.number}.pdf`} subject={`${tr('Work order', "Ordre d'intervention")} ${o.number}`} to={o.client?.email ?? ''} />
          <PrintButton />
        </div>
      </div>
      <ErrorText error={w.error} />
      <article className="card printable">
        <div className="doc-head">
          <div>{co.logoData && <img src={co.logoData} alt={co.displayName} style={{ maxHeight: 54, marginBottom: 6 }} />}<h2>{co.displayName}</h2><p className="muted">{co.address}{co.phone ? <><br />{co.phone}</> : null}{co.email ? <><br />{co.email}</> : null}</p></div>
          <div className="right"><h1 style={{ color: '#64748b', margin: 0 }}>{tr('WORK ORDER', "ORDRE D'INTERVENTION")}</h1><p>{o.number}</p></div>
        </div>

        <table className="sheet">
          <tbody>
            <tr className="lbl"><th>{tr('Requestor name', 'Demandeur')}</th><th>{tr('Phone', 'Téléphone')}</th><th>{tr('Email', 'E-mail')}</th></tr>
            <tr><td>{o.client?.contactPerson || o.client?.legalName}</td><td>{o.client?.phone}</td><td>{o.client?.email}</td></tr>
            <tr className="lbl"><th>{tr('Work order ID', "N° d'ordre")}</th><th colSpan={2}>{tr('Location address', 'Adresse du site')}</th></tr>
            <tr><td>{o.number}</td><td colSpan={2}>{loc}</td></tr>
            <tr className="lbl"><th>{tr('Priority', 'Priorité')}</th><th>{tr('Order date', 'Date de la demande')}</th><th>{tr('Date completed', "Date d'achèvement")}</th></tr>
            <tr><td>{o.priority}</td><td>{date(o.createdAt, locale)}</td><td>{completedAt ? date(completedAt, locale) : '—'}</td></tr>
            <tr className="lbl"><th>{tr('Work assigned to', 'Travaux confiés à')}</th><th colSpan={2}>{tr('Work billed to', 'Facturé à')}</th></tr>
            <tr><td>{assignees || '—'}</td><td colSpan={2}>{o.client?.legalName}</td></tr>
          </tbody>
        </table>

        <table className="sheet">
          <tbody>
            <tr className="lbl"><th>{tr('Request description', 'Travaux demandés')}</th></tr>
            <tr><td className="pre">{[o.title, o.description].filter(Boolean).join('\n')}</td></tr>
            <tr className="lbl"><th>{tr('Description of work completed', 'Travaux réalisés')}</th></tr>
            <tr><td className="pre">{completedDesc || '—'}</td></tr>
            <tr className="lbl"><th>{tr('Explanation of incomplete work', 'Travaux non réalisés')}</th></tr>
            <tr><td className="pre">{incomplete || '—'}</td></tr>
          </tbody>
        </table>

        <h3>{tr('Materials used', 'Matériel utilisé')}</h3>
        <table>
          <thead><tr><th>{tr('Description', 'Désignation')}</th><th className="num">{tr('Quantity', 'Quantité')}</th></tr></thead>
          <tbody>
            {materials.length ? materials.map((m) => (
              <tr key={m.code || m.name}><td>{m.name}</td><td className="num">{num(m.qty, locale)} {m.unit}</td></tr>
            )) : <tr><td colSpan={2} className="muted">{tr('No materials recorded', 'Aucun matériel enregistré')}</td></tr>}
          </tbody>
        </table>

        {signature?.data && (
          <div style={{ marginTop: 18 }}>
            <p className="muted">{tr('Signature captured on site', 'Signature recueillie sur place')}{signature.by ? ` — ${signature.by}` : ''}</p>
            <img src={signature.data} alt="signature" style={{ maxHeight: 90, border: '1px solid var(--border)', borderRadius: 6, padding: 4, background: '#fff' }} />
          </div>
        )}

        <div className="signatures">
          <div>{tr('Work completed by', 'Travaux réalisés par')}<br /><strong>{technicians || '—'}</strong><br />{completedAt ? dateTime(completedAt, locale) : ''}</div>
          <div>{tr('Received & approved by client (name, signature, date)', 'Reçu et approuvé par le client (nom, signature, date)')}</div>
        </div>
      </article>
    </>
  );
}
