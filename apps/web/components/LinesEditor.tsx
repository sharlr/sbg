'use client';
import { useTenant } from './TenantShell';
import { useApi } from './ui';
import { money, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export interface Line { itemId: string; description: string; qty: string; unitPrice: string; taxRate: string; discountPct: string }
export const blankLine = (): Line => ({ itemId: '', description: '', qty: '1', unitPrice: '0', taxRate: '0', discountPct: '0' });
export const toLines = (rows?: any[] | null): Line[] => rows?.length
  ? rows.map((l) => ({ itemId: l.itemId ?? '', description: l.description, qty: String(l.qty), unitPrice: String(l.unitPrice), taxRate: String(l.taxRate ?? 0), discountPct: String(l.discountPct ?? 0) }))
  : [blankLine()];
/** API shape of the lines (empty item = free text). */
export const linesBody = (lines: Line[]) => lines.map((l) => ({ ...(l.itemId && { itemId: l.itemId }), description: l.description, qty: l.qty, unitPrice: l.unitPrice, taxRate: l.taxRate || '0', discountPct: l.discountPct || '0' }));

/** Item table + document discount + live totals, shared by invoices, quotations, bills and recurring profiles. */
export function LinesEditor({ lines, setLines, discType, setDiscType, discValue, setDiscValue, currency, isPurchase = false }: {
  lines: Line[]; setLines: (l: Line[]) => void; discType: string; setDiscType: (v: string) => void; discValue: string; setDiscValue: (v: string) => void;
  currency: string; isPurchase?: boolean;
}) {
  const { base } = useTenant();
  const { tr, locale } = useI18n();
  const items = useApi<any>(`${base}/r/items?limit=200`);
  const taxes = useApi<{ items: { id: string; name: string; rate: string; isActive: boolean }[] }>(`${base}/r/tax-categories?limit=200`);
  const cats = (taxes.data?.items ?? []).filter((t) => t.isActive).sort((a, b) => Number(a.rate) - Number(b.rate));
  const catFor = (rate: string) => cats.find((t) => Number(t.rate) === Number(rate || 0));
  const rateLabel = (rate: string) => { const c = catFor(rate); return c ? `${c.name} (${Number(c.rate)}%)` : `${Number(rate || 0)}%`; };
  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  function pickItem(i: number, itemId: string) {
    const it = items.data?.items.find((x: any) => x.id === itemId);
    setLine(i, { itemId, ...(it && { description: it.description ? `${it.name}\n${it.description}` : it.name, unitPrice: String((isPurchase ? it.purchasePrice : it.sellingPrice) ?? 0) }) });
  }
  // Live preview (the server recomputes exactly): line discount, then document discount spread before tax.
  const lineTotal = (l: Line) => Number(l.qty) * Number(l.unitPrice) * (1 - Number(l.discountPct || 0) / 100);
  const subtotal = lines.reduce((s, l) => s + lineTotal(l), 0);
  const discountAmount = !discType || !Number(discValue) ? 0 : discType === 'PERCENT' ? (subtotal * Number(discValue)) / 100 : Number(discValue);
  const factor = subtotal ? (subtotal - discountAmount) / subtotal : 1;
  const tax = lines.reduce((s, l) => s + (lineTotal(l) * factor * Number(l.taxRate || 0)) / 100, 0);
  const total = subtotal - discountAmount + tax;
  // Tax per rate, for the totals breakdown.
  const byRate = [...lines.reduce((m, l) => { const r = String(Number(l.taxRate || 0)); const t = (lineTotal(l) * factor * Number(r)) / 100; return t ? m.set(r, (m.get(r) ?? 0) + t) : m; }, new Map<string, number>())];

  return (
    <>
      <div className="table-wrap">
        <table className="lines">
          <thead><tr><th>{tr('Item', 'Article')}</th><th>{tr('Description', 'Désignation')}</th><th>{tr('Qty', 'Qté')}</th><th>{tr('Unit price', 'P.U.')}</th><th>{tr('Disc %', 'Remise %')}</th><th>{tr('Tax %', 'TVA %')}</th><th className="num">{tr('Amount', 'Montant')}</th><th /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td><select value={l.itemId} onChange={(e) => pickItem(i, e.target.value)}>
                  <option value="">{tr('— free text —', '— texte libre —')}</option>
                  {items.data?.items.map((it: any) => <option key={it.id} value={it.id}>{it.code} · {it.name}</option>)}
                </select></td>
                <td><textarea value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} required rows={Math.min(8, Math.max(2, l.description.split('\n').length))} placeholder={tr('Title on the first line, details below', 'Titre sur la 1re ligne, détails en dessous')} /></td>
                <td><input className="qty" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} inputMode="decimal" required /></td>
                <td><input className="qty" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} inputMode="decimal" required /></td>
                <td><input className="qty narrow-input" value={l.discountPct} onChange={(e) => setLine(i, { discountPct: e.target.value })} inputMode="decimal" aria-label={tr('Line discount %', 'Remise ligne %')} /></td>
                <td><TaxSelect value={l.taxRate} cats={cats} label={rateLabel} onChange={(v) => setLine(i, { taxRate: v })} /></td>
                <td className="num">{num(lineTotal(l), locale)}</td>
                <td><button type="button" className="link danger" onClick={() => setLines(lines.filter((_, j) => j !== i))} disabled={lines.length === 1}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row spread">
        <button type="button" className="secondary" onClick={() => setLines([...lines, { ...blankLine(), taxRate: lines.at(-1)?.taxRate ?? '0' }])}>+ {tr('Add line', 'Ajouter une ligne')}</button>
        <label className="inline">{tr('Tax category for all lines', 'Taxe pour toutes les lignes')}
          <select value="" onChange={(e) => e.target.value !== '' && setLines(lines.map((l) => ({ ...l, taxRate: e.target.value })))}>
            <option value="">{tr('— choose to apply —', '— choisir pour appliquer —')}</option>
            {!catFor('0') && <option value="0">{tr('No tax', 'Sans taxe')} (0%)</option>}
            {cats.map((t) => <option key={t.id} value={String(Number(t.rate))}>{t.name} ({Number(t.rate)}%)</option>)}
          </select>
        </label>
      </div>
      <div className="doc-sum">
        <label className="inline">{tr('Discount', 'Remise')}
          <select value={discType} onChange={(e) => setDiscType(e.target.value)}>
            <option value="">{tr('None', 'Aucune')}</option>
            <option value="PERCENT">%</option>
            <option value="AMOUNT">{tr('Amount', 'Montant')} ({currency})</option>
          </select>
          {discType && <input className="qty" value={discValue} onChange={(e) => setDiscValue(e.target.value)} inputMode="decimal" placeholder="0" />}
        </label>
        <table className="doc-sum-table"><tbody>
          <tr><td>{tr('Sub total', 'Sous-total')}</td><td className="num">{money(subtotal, currency, locale)}</td></tr>
          {discountAmount > 0 && <tr><td>{tr('Discount', 'Remise')}{discType === 'PERCENT' ? ` (${discValue}%)` : ''}</td><td className="num">− {money(discountAmount, currency, locale)}</td></tr>}
          {byRate.map(([rate, amount]) => <tr key={rate}><td>{rateLabel(rate)}</td><td className="num">{money(amount, currency, locale)}</td></tr>)}
          <tr className="doc-sum-total"><td>{tr('Total', 'Total')} ({currency})</td><td className="num">{money(total, currency, locale)}</td></tr>
        </tbody></table>
      </div>
    </>
  );
}

/** Tax picker: the active tax categories; a rate that matches none (older documents) stays selectable as "custom". */
function TaxSelect({ value, cats, label, onChange }: { value: string; cats: { id: string; name: string; rate: string }[]; label: (r: string) => string; onChange: (v: string) => void }) {
  const { tr } = useI18n();
  const v = String(Number(value || 0));
  const known = v === '0' || cats.some((t) => Number(t.rate) === Number(v));
  return (
    <select className="tax-select" value={v} onChange={(e) => onChange(e.target.value)} aria-label={tr('Tax', 'Taxe')}>
      {!cats.some((t) => Number(t.rate) === 0) && <option value="0">{tr('No tax', 'Sans taxe')}</option>}
      {cats.map((t) => <option key={t.id} value={String(Number(t.rate))}>{t.name} ({Number(t.rate)}%)</option>)}
      {!known && <option value={v}>{label(v)} — {tr('custom', 'personnalisé')}</option>}
    </select>
  );
}
