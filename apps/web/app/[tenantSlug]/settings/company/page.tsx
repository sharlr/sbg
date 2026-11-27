'use client';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { isoDay } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { resizeImage } from '@/lib/image';

interface Series { code: string; pattern: string; resetPeriod: string; nextNumber: number; preview: string }

const SERIES_NAMES: Record<string, [string, string]> = {
  INV: ['Customer invoices', 'Factures clients'], QUO: ['Quotations', 'Devis'], PUR: ['Supplier bills', 'Factures fournisseurs'],
  RCT: ['Customer receipts', 'Encaissements'], PAY: ['Supplier payments', 'Paiements fournisseurs'], DN: ['Delivery notes', 'Bons de livraison'],
  EXP: ['Expenses', 'Dépenses'], TRF: ['Bank transfers', 'Virements'], WO: ['Work orders', 'Ordres d’intervention'],
  VIS: ['Client visits', 'Visites'], JE: ['Journal entries', 'Écritures'],
};

/** Logo picker with preview; value undefined = unchanged, null = removed. */
function LogoField({ label, current, value, onChange, onError }: {
  label: string; current?: string | null; value: string | null | undefined; onChange: (v: string | null) => void; onError: (m: string) => void;
}) {
  const { tr } = useI18n();
  const shown = value === undefined ? current : value;
  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) try { onChange(await resizeImage(f, 480, 240)); } catch (err: any) { onError(err.message); }
  }
  return (
    <div className="logo-row">
      <div className="logo-preview">{shown ? <img src={shown} alt="logo" /> : <span className="muted">{tr('No logo', 'Aucun logo')}</span>}</div>
      <div>
        <label>{label}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} /></label>
        {shown && <button type="button" className="link danger" onClick={() => onChange(null)}>{tr('Remove logo', 'Retirer le logo')}</button>}
      </div>
    </div>
  );
}

export default function CompanySettingsPage() {
  const { base, can, reload } = useTenant();
  const { tr, locale } = useI18n();
  const company = useApi<any>(`${base}/settings/company`);
  const series = useApi<Series[]>(`${base}/settings/numbering`);
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  const [altLogo, setAltLogo] = useState<string | null | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState<{ dateFormat?: string; timeFormat?: string }>({});
  const act = useAction();
  const c = company.data;
  if (!c) return <ErrorText error={company.error} />;
  const pf = preview.dateFormat ?? c.dateFormat ?? 'DD/MM/YYYY';
  const pt = preview.timeFormat ?? c.timeFormat ?? '24h';
  // Sample: 27 November 2026, 14:30.
  const previewText = `${String(pf).replace(/YYYY|MMM|MM|DD/g, (t: string) => ({ YYYY: '2026', MMM: locale === 'fr' ? 'nov.' : 'Nov', MM: '11', DD: '27' } as Record<string, string>)[t])} ${pt === '12h' ? '2:30 PM' : '14:30'}`;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(false);
    const f = Object.fromEntries([...new FormData(e.currentTarget)].filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    const body: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(f)) body[k] = v === '' ? null : v;
    for (const k of ['legalName', 'displayName', 'defaultLocale', 'timezone', 'baseCurrency']) if (body[k] === null) delete body[k];
    if (!can('accounting.write')) delete body.lockDate;
    if (logo !== undefined) body.logoData = logo;
    if (altLogo !== undefined) body.altLogoData = altLogo;
    if (await act.run(() => api(`${base}/settings/company`, { method: 'PATCH', body }))) {
      setSaved(true); setLogo(undefined); setAltLogo(undefined);
      await company.reload();
      reload();
    }
  }

  return (
    <>
      <div className="page-head"><h1>{tr('Company settings', 'Paramètres société')}</h1></div>
      <form onSubmit={submit}>
        <Card title={tr('Identity (printed on quotations and invoices)', 'Identité (imprimée sur devis et factures)')}>
          <LogoField label={tr('Logo', 'Logo')} current={c.logoData} value={logo} onChange={setLogo} onError={act.setError} />
          <div className="grid2">
            <label>{tr('Legal name', 'Raison sociale')}<input name="legalName" defaultValue={c.legalName} required /></label>
            <label>{tr('Display name', 'Nom commercial')}<input name="displayName" defaultValue={c.displayName} required /></label>
            <label>{tr('Address (one line per row)', 'Adresse (une ligne par rangée)')}<textarea name="address" defaultValue={c.address ?? ''} rows={3} /></label>
            <div>
              <label>{tr('Phone', 'Téléphone')}<input name="phone" defaultValue={c.phone ?? ''} /></label>
              <label>Email<input name="email" type="email" defaultValue={c.email ?? ''} /></label>
            </div>
            <label>{tr('Website', 'Site web')}<input name="website" defaultValue={c.website ?? ''} placeholder="www.example.com" /></label>
            <label>{tr('Tax ID', 'NIF')}<input name="taxId" defaultValue={c.taxId ?? ''} /></label>
          </div>
        </Card>
        <Card title={tr('Secondary print format (quotations & invoices)', 'Format d’impression secondaire (devis & factures)')}>
          <p className="muted">{tr(
            'An alternative identity chosen at print time from the document page. Empty fields fall back to the main identity; numbering stays the same.',
            'Une identité alternative choisie au moment d’imprimer depuis la page du document. Les champs vides reprennent l’identité principale ; la numérotation reste identique.',
          )}</p>
          <LogoField label={tr('Secondary logo', 'Logo secondaire')} current={c.altLogoData} value={altLogo} onChange={setAltLogo} onError={act.setError} />
          <div className="grid2">
            <label>{tr('Secondary company name', 'Nom de société secondaire')}<input name="altCompanyName" defaultValue={c.altCompanyName ?? ''} /></label>
            <label>{tr('Website', 'Site web')}<input name="altWebsite" defaultValue={c.altWebsite ?? ''} placeholder="www.example.com" /></label>
            <label>{tr('Address (one line per row)', 'Adresse (une ligne par rangée)')}<textarea name="altAddress" defaultValue={c.altAddress ?? ''} rows={3} /></label>
            <div>
              <label>{tr('Phone', 'Téléphone')}<input name="altPhone" defaultValue={c.altPhone ?? ''} /></label>
              <label>Email<input name="altEmail" type="email" defaultValue={c.altEmail ?? ''} /></label>
            </div>
          </div>
        </Card>
        <Card title={tr('Default notes on documents', 'Notes par défaut sur les documents')}>
          <p className="muted">{tr('Printed at the bottom when a document has no notes of its own.', 'Imprimées en bas lorsqu’un document n’a pas ses propres notes.')}</p>
          <div className="grid2">
            <label>{tr('Invoice notes', 'Notes de facture')}<textarea name="invoiceNotes" defaultValue={c.invoiceNotes ?? ''} rows={3} placeholder="Thanks for your business." /></label>
            <label>{tr('Quotation notes', 'Notes de devis')}<textarea name="quoteNotes" defaultValue={c.quoteNotes ?? ''} rows={3} placeholder="Looking forward for your business." /></label>
          </div>
        </Card>
        <Card title={tr('Regional & accounting', 'Régional & comptabilité')}>
          <div className="grid2">
            <label>{tr('Default language', 'Langue par défaut')}<select name="defaultLocale" defaultValue={c.defaultLocale}><option value="fr">Français</option><option value="en">English</option></select></label>
            <label>{tr('Timezone', 'Fuseau horaire')}<input name="timezone" defaultValue={c.timezone} list="tz-list" placeholder="Africa/Djibouti" />
              <datalist id="tz-list">{['Africa/Djibouti', 'Africa/Nairobi', 'Africa/Addis_Ababa', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Kolkata', 'Asia/Shanghai', 'Europe/Paris', 'Europe/London', 'America/New_York', 'UTC'].map((z) => <option key={z} value={z} />)}</datalist>
            </label>
            <label>{tr('Date format', 'Format de date')}
              <select name="dateFormat" defaultValue={c.dateFormat ?? 'DD/MM/YYYY'} onChange={(e) => setPreview({ ...preview, dateFormat: e.target.value })}>
                {['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD.MM.YYYY', 'DD MMM YYYY', 'MMM DD, YYYY'].map((x) => <option key={x}>{x}</option>)}
              </select>
            </label>
            <label>{tr('Time format', 'Format d’heure')}
              <select name="timeFormat" defaultValue={c.timeFormat ?? '24h'} onChange={(e) => setPreview({ ...preview, timeFormat: e.target.value })}>
                <option value="24h">{tr('24-hour (14:30)', '24 heures (14:30)')}</option><option value="12h">{tr('12-hour (2:30 PM)', '12 heures (2:30 PM)')}</option>
              </select>
            </label>
            <p className="muted small span2">{tr('Preview', 'Aperçu')}: <strong>{previewText}</strong> · {tr('Used on every screen and printed document. A branch can override these in Branches; users see their own branch’s settings.', 'Utilisé sur tous les écrans et documents imprimés. Une agence peut les remplacer dans Agences ; chaque utilisateur voit ceux de son agence.')}</p>
            <label>{tr('Base currency (locked once posted)', 'Devise de base (verrouillée après écritures)')}<input name="baseCurrency" defaultValue={c.baseCurrency} pattern="[A-Z]{3}" /></label>
            {can('accounting.write') && <label>{tr('Accounting locked up to', 'Période comptable clôturée jusqu’au')}<input type="date" name="lockDate" defaultValue={isoDay(c.lockDate)} /></label>}
          </div>
        </Card>
        <ErrorText error={act.error} />
        <div className="row">
          <button disabled={act.busy}>{tr('Save', 'Enregistrer')}</button>
          {saved && <span className="ok">{tr('Saved.', 'Enregistré.')}</span>}
        </div>
      </form>

      <Card title={tr('Document naming series', 'Séries de numérotation')}>
        <p className="muted">{tr(
          'Tokens: {YYYY} year, {YY} short year, {MM} month, {DD} day (from the document date), and one counter such as {#####} (number of # = minimum digits). Example: INV-{YYYY}-{####} → INV-2026-0001.',
          'Jetons : {YYYY} année, {YY} année courte, {MM} mois, {DD} jour (date du document), et un compteur comme {#####} (nombre de # = chiffres minimum). Exemple : FAC/{YY}{MM}/{####} → FAC/2611/0001.',
        )}</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{tr('Document', 'Document')}</th><th>{tr('Pattern', 'Modèle')}</th><th>{tr('Counter reset', 'Remise à zéro')}</th><th>{tr('Next number', 'Prochain n°')}</th><th>{tr('Next document', 'Prochain document')}</th><th /></tr></thead>
            <tbody>{series.data?.map((s) => <SeriesRow key={s.code} s={s} onSaved={series.reload} />)}</tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

/** Client-side preview mirroring the server formatter (the server validates and is authoritative). */
function preview(pattern: string, n: number) {
  const d = new Date();
  const y = String(d.getFullYear());
  return pattern.replace(/\{YYYY\}/g, y).replace(/\{YY\}/g, y.slice(2)).replace(/\{MM\}/g, String(d.getMonth() + 1).padStart(2, '0'))
    .replace(/\{DD\}/g, String(d.getDate()).padStart(2, '0')).replace(/\{(#{1,9})\}/g, (_m, h: string) => String(n).padStart(h.length, '0'));
}

function SeriesRow({ s, onSaved }: { s: Series; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr, L } = useI18n();
  const [pattern, setPattern] = useState(s.pattern);
  const [reset, setReset] = useState(s.resetPeriod);
  const [next, setNext] = useState(String(s.nextNumber));
  const act = useAction();
  const dirty = pattern !== s.pattern || reset !== s.resetPeriod || next !== String(s.nextNumber);
  async function save() {
    if (await act.run(() => api(`${base}/settings/numbering/${s.code}`, { method: 'PATCH', body: { pattern, resetPeriod: reset, nextNumber: Number(next) } }))) onSaved();
  }
  return (
    <>
      <tr>
        <td>{L(SERIES_NAMES[s.code] ?? [s.code, s.code])}</td>
        <td><input className="pattern-input" value={pattern} onChange={(e) => setPattern(e.target.value)} spellCheck={false} /></td>
        <td>
          <select value={reset} onChange={(e) => setReset(e.target.value)}>
            <option value="NEVER">{tr('Never', 'Jamais')}</option>
            <option value="YEARLY">{tr('Every year', 'Chaque année')}</option>
            <option value="MONTHLY">{tr('Every month', 'Chaque mois')}</option>
          </select>
        </td>
        <td><input className="qty" type="number" min={1} value={next} onChange={(e) => setNext(e.target.value)} /></td>
        <td><code>{dirty ? preview(pattern, Number(next) || 1) : s.preview}</code></td>
        <td>{dirty && <button type="button" onClick={save} disabled={act.busy}>{tr('Save', 'Enregistrer')}</button>}</td>
      </tr>
      {act.error && <tr><td colSpan={6}><ErrorText error={act.error} /></td></tr>}
    </>
  );
}
