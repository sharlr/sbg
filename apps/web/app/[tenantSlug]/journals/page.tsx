'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { sourceHref, useTenant } from '@/components/TenantShell';
import { Badge, Card, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, money, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function JournalsPage() {
  const { base, href, can, ctx } = useTenant();
  const { tr, locale } = useI18n();
  const only = useSearchParams().get('id');
  const [sourceType, setSourceType] = useState('');
  const list = useApi<any[]>(only ? null : `${base}/journals${sourceType ? `?sourceType=${sourceType}` : ''}`);
  const single = useApi<any>(only ? `${base}/journals/${only}` : null);
  const entries = only ? (single.data ? [single.data] : []) : list.data ?? [];
  const [open, setOpen] = useState(false);
  const act = useAction();
  const cur = ctx.company?.baseCurrency;

  async function reverse(je: any) {
    if (!confirm(tr(`Post a reversal of ${je.number}?`, `Extourner l’écriture ${je.number} ?`))) return;
    if (await act.run(() => api(`${base}/journals/${je.id}/reverse`, { method: 'POST', body: {} }))) { await list.reload(); await single.reload(); }
  }

  return (
    <>
      <div className="page-head">
        <h1>{tr('Journal entries', 'Écritures comptables')}</h1>
        <div className="row">
          {only ? <Link href={href('journals')}>{tr('All entries', 'Toutes les écritures')}</Link> : (
            <select value={sourceType} onChange={(e) => setSourceType(e.target.value)}>
              <option value="">{tr('All sources', 'Toutes origines')}</option>
              {['INVOICE', 'PURCHASE', 'PAYMENT', 'DELIVERY', 'EXPENSE', 'TRANSFER', 'ADJUSTMENT', 'PAYROLL', 'PAYROLL_PAYMENT', 'MANUAL', 'OPENING', 'REVERSAL'].map((s) => <option key={s}>{s}</option>)}
            </select>
          )}
          {can('accounting.write') && <button onClick={() => setOpen(true)}>{tr('Manual entry', 'Écriture manuelle')}</button>}
        </div>
      </div>
      <p className="muted">{tr('Posted entries are immutable. Corrections are made by reversal.', 'Les écritures validées sont définitives. Les corrections se font par extourne.')}</p>
      <ErrorText error={list.error || single.error || act.error} />
      {entries.map((je) => {
        const src = sourceHref(href, { type: je.sourceType, id: je.sourceId });
        return (
          <Card key={je.id} title={<>{je.number} · {date(je.entryDate, locale)} · {je.memo} <Badge value={je.sourceType} /> <Badge value={je.status} /></>}
            actions={<>
              {src && <Link href={src}>{tr('Source document', 'Pièce d’origine')}</Link>}
              {je.status === 'POSTED' && ['MANUAL', 'OPENING'].includes(je.sourceType) && can('accounting.write') && <button className="link danger" onClick={() => reverse(je)}>{tr('Reverse', 'Extourner')}</button>}
            </>}>
            <table>
              <thead><tr><th>{tr('Account', 'Compte')}</th><th>{tr('Description', 'Libellé')}</th><th className="num">{tr('Debit', 'Débit')}</th><th className="num">{tr('Credit', 'Crédit')}</th><th className="num">{tr('Transaction amount', 'Montant devise')}</th></tr></thead>
              <tbody>{je.lines.map((l: any) => (
                <tr key={l.id}><td>{l.account.code} · {l.account.name}</td><td>{l.description}</td>
                  <td className="num">{Number(l.debit) ? money(l.debit, cur, locale) : ''}</td><td className="num">{Number(l.credit) ? money(l.credit, cur, locale) : ''}</td>
                  <td className="num muted">{l.currencyCode !== cur ? `${money(l.fxAmount, l.currencyCode, locale)} @ ${l.rate}` : ''}</td></tr>
              ))}</tbody>
            </table>
          </Card>
        );
      })}
      {open && <ManualEntry onClose={() => setOpen(false)} onSaved={() => { setOpen(false); void list.reload(); }} />}
    </>
  );
}

function ManualEntry({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const accounts = useApi<{ id: string; label: string }[]>(`${base}/r/accounts/options`);
  const [lines, setLines] = useState([{ accountId: '', debit: '', credit: '' }, { accountId: '', debit: '', credit: '' }]);
  const act = useAction();
  const d = lines.reduce((s, l) => s + Number(l.debit || 0), 0);
  const c = lines.reduce((s, l) => s + Number(l.credit || 0), 0);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await act.run(() => api(`${base}/journals`, {
      method: 'POST',
      body: { date: f.get('date'), memo: f.get('memo'), opening: f.get('opening') === 'on', lines: lines.map((l) => ({ accountId: l.accountId, debit: l.debit || '0', credit: l.credit || '0' })) },
    }));
    if (ok) onSaved();
  }
  const set = (i: number, k: string, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <Modal title={tr('Manual journal entry', 'Écriture manuelle')} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="grid2">
          <label>{tr('Date', 'Date')}<input type="date" name="date" defaultValue={today()} required /></label>
          <label>{tr('Memo', 'Libellé')}<input name="memo" required minLength={2} /></label>
        </div>
        <label className="check"><input type="checkbox" name="opening" /> {tr('Opening balances', 'Soldes d’ouverture')}</label>
        <table>
          <thead><tr><th>{tr('Account', 'Compte')}</th><th>{tr('Debit', 'Débit')}</th><th>{tr('Credit', 'Crédit')}</th><th /></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td><select value={l.accountId} onChange={(e) => set(i, 'accountId', e.target.value)} required><option value="">—</option>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></td>
              <td><input className="qty" inputMode="decimal" value={l.debit} onChange={(e) => set(i, 'debit', e.target.value)} /></td>
              <td><input className="qty" inputMode="decimal" value={l.credit} onChange={(e) => set(i, 'credit', e.target.value)} /></td>
              <td><button type="button" className="link danger" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button></td>
            </tr>
          ))}</tbody>
        </table>
        <div className="row spread">
          <button type="button" className="secondary" onClick={() => setLines([...lines, { accountId: '', debit: '', credit: '' }])}>+ {tr('Line', 'Ligne')}</button>
          <span className={Math.abs(d - c) < 0.005 && d > 0 ? 'ok' : 'error'}>{tr('Debit', 'Débit')} {d} · {tr('Credit', 'Crédit')} {c}</span>
        </div>
        <ErrorText error={act.error} />
        <button disabled={act.busy}>{tr('Post entry', 'Valider l’écriture')}</button>
      </form>
    </Modal>
  );
}
