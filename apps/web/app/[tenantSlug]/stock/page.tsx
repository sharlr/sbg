'use client';
import { useState, type FormEvent } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, CsvButton, ErrorText, Modal, RefSelect, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, money, num, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

export default function StockPage() {
  const { base, can, ctx } = useTenant();
  const { tr, locale } = useI18n();
  const [warehouseId, setWarehouseId] = useState('');
  const balances = useApi<any[]>(`${base}/stock/balances${warehouseId ? `?warehouseId=${warehouseId}` : ''}`);
  const entries = useApi<any[]>(`${base}/stock/entries`);
  const [modal, setModal] = useState<'adjust' | 'transfer' | null>(null);
  const cur = ctx.company?.baseCurrency;
  const reload = () => { setModal(null); void balances.reload(); void entries.reload(); };

  return (
    <>
      <div className="page-head">
        <h1>{tr('Stock & movements', 'Stock & mouvements')}</h1>
        <div className="row">
          <RefSelect path={`${base}/r/warehouses/options`} value={warehouseId} onChange={setWarehouseId} placeholder={tr('All warehouses', 'Tous les entrepôts')} />
          {balances.data && <CsvButton name="stock" headers={['Item', 'Name', 'Warehouse', 'Qty', 'Avg cost', 'Value']}
            rows={balances.data.map((b) => [b.item.code, b.item.name, b.warehouse.code, b.qty, b.avgCost, b.value])} />}
          {can('inventory.write') && <>
            <button onClick={() => setModal('adjust')}>{tr('Adjustment', 'Ajustement')}</button>
            <button className="secondary" onClick={() => setModal('transfer')}>{tr('Transfer', 'Transfert')}</button>
          </>}
        </div>
      </div>
      <p className="muted">{tr('Purchases add stock when a supplier bill is posted; deliveries remove it. Valuation: moving weighted average.', 'Les achats entrent en stock à la validation de la facture fournisseur ; les livraisons le sortent. Valorisation : CMUP.')}</p>
      <ErrorText error={balances.error || entries.error} />
      <Card title={tr('Balances', 'Soldes')}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{tr('Item', 'Article')}</th><th>{tr('Warehouse', 'Entrepôt')}</th><th className="num">{tr('Qty', 'Qté')}</th><th className="num">{tr('Avg cost', 'Coût moyen')}</th><th className="num">{tr('Value', 'Valeur')}</th><th /></tr></thead>
            <tbody>{balances.data?.map((b) => (
              <tr key={`${b.itemId}${b.warehouseId}`}>
                <td>{b.item.code} · {b.item.name}</td><td>{b.warehouse.code}</td><td className="num">{num(b.qty, locale)} {b.item.unit}</td>
                <td className="num">{money(b.avgCost, cur, locale)}</td><td className="num">{money(b.value, cur, locale)}</td>
                <td>{b.belowMinimum && <Badge value="BELOW_MINIMUM" />}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      <Card title={tr('Recent movements', 'Mouvements récents')}>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{tr('Date', 'Date')}</th><th>{tr('Item', 'Article')}</th><th>{tr('Warehouse', 'Entrepôt')}</th><th>{tr('Type', 'Type')}</th><th className="num">{tr('In', 'Entrée')}</th><th className="num">{tr('Out', 'Sortie')}</th><th className="num">{tr('Unit cost', 'Coût unitaire')}</th><th>{tr('Source', 'Origine')}</th></tr></thead>
            <tbody>{entries.data?.slice(0, 100).map((e) => (
              <tr key={e.id}>
                <td>{date(e.entryDate, locale)}</td><td>{e.item.code}</td><td>{e.warehouse.code}</td><td><Badge value={e.movementType} /></td>
                <td className="num">{Number(e.qtyIn) ? num(e.qtyIn, locale) : ''}</td><td className="num">{Number(e.qtyOut) ? num(e.qtyOut, locale) : ''}</td>
                <td className="num">{money(e.unitCost, cur, locale)}</td><td className="muted">{e.sourceType}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      {modal && <StockForm mode={modal} onClose={() => setModal(null)} onSaved={reload} />}
    </>
  );
}

function StockForm({ mode, onClose, onSaved }: { mode: 'adjust' | 'transfer'; onClose: () => void; onSaved: () => void }) {
  const { base } = useTenant();
  const { tr } = useI18n();
  const act = useAction();
  const [item, setItem] = useState('');
  const [w1, setW1] = useState('');
  const [w2, setW2] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body = mode === 'adjust'
      ? { itemId: item, warehouseId: w1, qty: f.qty, ...(f.unitCost && { unitCost: f.unitCost }), reason: f.reason, date: f.date }
      : { itemId: item, fromWarehouseId: w1, toWarehouseId: w2, qty: f.qty, date: f.date };
    if (await act.run(() => api(`${base}/stock/${mode === 'adjust' ? 'adjustments' : 'transfers'}`, { method: 'POST', body }))) onSaved();
  }
  return (
    <Modal title={mode === 'adjust' ? tr('Stock adjustment', 'Ajustement de stock') : tr('Warehouse transfer', 'Transfert entre entrepôts')} onClose={onClose}>
      <form onSubmit={submit}>
        <label>{tr('Item', 'Article')}<RefSelect path={`${base}/r/items/options`} value={item} onChange={setItem} required /></label>
        <label>{mode === 'adjust' ? tr('Warehouse', 'Entrepôt') : tr('From', 'De')}<RefSelect path={`${base}/r/warehouses/options`} value={w1} onChange={setW1} required /></label>
        {mode === 'transfer' && <label>{tr('To', 'Vers')}<RefSelect path={`${base}/r/warehouses/options`} value={w2} onChange={setW2} required /></label>}
        <div className="grid2">
          <label>{mode === 'adjust' ? tr('Quantity (+ add / − remove)', 'Quantité (+ ajout / − retrait)') : tr('Quantity', 'Quantité')}<input name="qty" inputMode="decimal" required /></label>
          {mode === 'adjust' && <label>{tr('Unit cost (for additions)', 'Coût unitaire (ajouts)')}<input name="unitCost" inputMode="decimal" /></label>}
          <label>{tr('Date', 'Date')}<input type="date" name="date" defaultValue={today()} required /></label>
        </div>
        {mode === 'adjust' && <label>{tr('Reason', 'Motif')}<input name="reason" required minLength={3} /></label>}
        <ErrorText error={act.error} />
        <button disabled={act.busy}>{tr('Post', 'Valider')}</button>
      </form>
    </Modal>
  );
}
