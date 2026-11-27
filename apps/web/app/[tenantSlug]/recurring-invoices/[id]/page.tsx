'use client';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { LinesEditor, linesBody, toLines, type Line } from '@/components/LinesEditor';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, ErrorText, RefSelect, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { isoDay, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const FREQ: [string, string, string][] = [['WEEKLY', 'Week', 'Semaine'], ['MONTHLY', 'Month', 'Mois'], ['QUARTERLY', '3 Months', '3 mois'], ['HALF_YEARLY', '6 Months', '6 mois'], ['YEARLY', 'Year', 'An']];
const TERMS: [number, string, string][] = [[0, 'Due on Receipt', 'Payable à réception'], [7, 'Net 7', '7 jours'], [15, 'Net 15', '15 jours'], [30, 'Net 30', '30 jours'], [45, 'Net 45', '45 jours'], [60, 'Net 60', '60 jours']];

export default function RecurringInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { base } = useTenant();
  const isNew = id === 'new';
  const cloneId = useSearchParams().get('clone');
  const src = isNew ? cloneId : id;
  const r = useApi<any>(src ? `${base}/recurring-invoices/${src}` : null);
  if (src && !r.data) return <ErrorText error={r.error} />;
  // Clone = a new profile pre-filled from another one, starting today.
  const seed = isNew && r.data ? { ...r.data, name: `Copy of ${r.data.name}`, startDate: null, endDate: null } : null;
  return <ProfileForm key={r.data?.updatedAt ?? 'new'} profile={isNew ? null : r.data} seed={seed} />;
}

function ProfileForm({ profile, seed }: { profile: any | null; seed: any | null }) {
  const v = profile ?? seed;
  const { base, href, ctx, can } = useTenant();
  const { tr, locale } = useI18n();
  const router = useRouter();
  const [clientId, setClientId] = useState(v?.clientId ?? '');
  const [currency, setCurrency] = useState(v?.currencyCode ?? ctx.company?.baseCurrency ?? 'DJF');
  const [lines, setLines] = useState<Line[]>(toLines(v?.lines));
  const [discType, setDiscType] = useState<string>(v?.discountType ?? '');
  const [discValue, setDiscValue] = useState<string>(v?.discountType ? String(Number(v.discountValue)) : '');
  const [never, setNever] = useState(!v?.endDate);
  const act = useAction();
  const canWrite = can('sales.write');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body = {
      clientId, name: f.name, reference: f.reference || null, frequency: f.frequency, startDate: f.startDate, endDate: never ? null : f.endDate || null,
      paymentTermsDays: Number(f.paymentTermsDays), subject: f.subject || null, notes: f.notes || null, terms: f.terms || null, invoiceType: f.invoiceType,
      currencyCode: currency, createAs: f.createAs, lines: linesBody(lines),
      discountType: discType && Number(discValue) ? discType : null, ...(discType && Number(discValue) ? { discountValue: discValue } : {}),
    };
    const saved = await act.run(() => api(profile ? `${base}/recurring-invoices/${profile.id}` : `${base}/recurring-invoices`, { method: profile ? 'PUT' : 'POST', body }));
    if (saved) router.replace(href(`recurring-invoices?id=${saved.id}`));
  }
  const back = href(profile ? `recurring-invoices?id=${profile.id}` : 'recurring-invoices');

  return (
    <>
      <div className="page-head">
        <h1>↻ {profile ? profile.name : tr('New Recurring Invoice', 'Nouvelle facture récurrente')} {profile && <Badge value={profile.status} />}</h1>
        <Link href={back}>{tr('Back', 'Retour')}</Link>
      </div>
      {profile?.lastError && <p className="error">⚠ {profile.lastError}</p>}
      <form onSubmit={submit}>
        <fieldset disabled={!canWrite} className="plain">
          <Card>
            <label className="req">{tr('Customer Name', 'Client')} *<RefSelect path={`${base}/r/clients/options`} value={clientId} onChange={setClientId} required placeholder={tr('Select Customer', 'Choisir un client')} /></label>
          </Card>
          <Card>
            <div className="grid2">
              <label className="req">{tr('Profile Name', 'Nom du profil')} *<input name="name" defaultValue={v?.name ?? ''} required maxLength={200} /></label>
              <label>{tr('Order Number', 'N° de commande')}<input name="reference" defaultValue={v?.reference ?? ''} maxLength={100} /></label>
              <label className="req">{tr('Repeat Every', 'Répéter chaque')} *
                <select name="frequency" defaultValue={v?.frequency ?? 'MONTHLY'}>{FREQ.map(([v, en, fr]) => <option key={v} value={v}>{locale === 'fr' ? fr : en}</option>)}</select>
              </label>
              <label>{tr('Payment Terms', 'Conditions de paiement')}
                <select name="paymentTermsDays" defaultValue={String(v?.paymentTermsDays ?? 0)}>{TERMS.map(([d, en, fr]) => <option key={d} value={d}>{locale === 'fr' ? fr : en}</option>)}</select>
              </label>
              <label>{tr('Start On', 'Début le')}<input type="date" name="startDate" defaultValue={isoDay(v?.startDate) || today()} min={profile ? undefined : today()} required /></label>
              <div>
                <label>{tr('Ends On', 'Fin le')}<input type="date" name="endDate" defaultValue={isoDay(v?.endDate)} disabled={never} required={!never} /></label>
                <label className="check"><input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} /> {tr('Never Expires', 'Sans fin')}</label>
              </div>
              <label>{tr('Currency', 'Devise')}<input value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} pattern="[A-Z]{3}" required /></label>
              <label>{tr('Invoice type', 'Type de facture')}
                <select name="invoiceType" defaultValue={v?.invoiceType ?? 'OTHER_SERVICE'}>
                  {['MONTHLY_SUPPORT', 'MATERIAL_SALE', 'INSTALLATION', 'REPAIR', 'MAINTENANCE', 'OTHER_SERVICE'].map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
                </select>
              </label>
            </div>
            <label>{tr('Subject', 'Objet')}<textarea name="subject" rows={2} maxLength={300} defaultValue={v?.subject ?? ''} placeholder={tr('Let your customer know what this Recurring Invoice is for', 'Indiquez au client l’objet de cette facture récurrente')} /></label>
          </Card>
          <Card title={tr('Item Table', 'Articles')}>
            <LinesEditor lines={lines} setLines={setLines} discType={discType} setDiscType={setDiscType} discValue={discValue} setDiscValue={setDiscValue} currency={currency} />
          </Card>
          <Card>
            <label>{tr('Customer Notes', 'Notes client')}<textarea name="notes" rows={5} defaultValue={v?.notes ?? ''} maxLength={4000} /></label>
            <label>{tr('Terms & Conditions', 'Conditions générales')}<textarea name="terms" rows={4} defaultValue={v?.terms ?? ''} maxLength={4000} placeholder={tr('Enter the terms and conditions of your business to be displayed in your transaction', 'Conditions générales affichées sur la facture')} /></label>
            <label>{tr('Preferences', 'Préférences')}
              <select name="createAs" defaultValue={v?.createAs ?? 'PENDING_APPROVAL'}>
                <option value="PENDING_APPROVAL">{tr('Create invoices and submit them for approval', 'Créer les factures et les soumettre à approbation')}</option>
                <option value="DRAFT">{tr('Create invoices as drafts', 'Créer les factures en brouillon')}</option>
              </select>
            </label>
          </Card>
        </fieldset>
        <ErrorText error={act.error} />
        {canWrite && (
          <div className="row">
            <button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button>
            <Link href={back}>{tr('Cancel', 'Annuler')}</Link>
          </div>
        )}
      </form>
    </>
  );
}
