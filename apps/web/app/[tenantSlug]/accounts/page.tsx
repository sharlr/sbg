'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ResourceForm, ResourcePage, type ResourceMeta } from '@/components/ResourcePage';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Acc {
  id: string; code: string; name: string; type: string; parentId: string | null; isGroup: boolean; isBank: boolean; isCash: boolean;
  systemKey: string | null; currencyCode: string | null; isActive: boolean; balance: string;
}
interface Node { key: string; label: string; acc?: Acc; type: string; children: Node[]; total: number }

const TYPES: [string, string, string, string][] = [
  ['ASSET', '1000', 'Assets', 'Actif'], ['LIABILITY', '2000', 'Liabilities', 'Passif'], ['EQUITY', '3000', 'Equity', 'Capitaux propres'],
  ['INCOME', '4000', 'Income', 'Produits'], ['EXPENSE', '5000', 'Expenses', 'Charges'],
];

/** Company → account types → accounts nested by parent; each node totals itself and everything below it. */
function buildTree(accounts: Acc[], locale: string): Node[] {
  const byParent = new Map<string | null, Acc[]>();
  const ids = new Set(accounts.map((a) => a.id));
  for (const a of accounts) {
    const p = a.parentId && ids.has(a.parentId) ? a.parentId : null;
    byParent.set(p, [...(byParent.get(p) ?? []), a]);
  }
  const make = (a: Acc): Node => {
    const children = (byParent.get(a.id) ?? []).map(make);
    return { key: a.id, label: `${a.code} · ${a.name}`, acc: a, type: a.type, children, total: Number(a.balance) + children.reduce((t, c) => t + c.total, 0) };
  };
  return TYPES.map(([type, code, en, fr]) => {
    const children = (byParent.get(null) ?? []).filter((a) => a.type === type).map(make);
    return { key: type, label: `${code} · ${locale === 'fr' ? fr : en}`, type, children, total: children.reduce((t, c) => t + c.total, 0) };
  });
}

export default function AccountsPage() {
  const { tr } = useI18n();
  const [view, setViewState] = useState<'tree' | 'list'>('tree');
  useEffect(() => { if (localStorage.getItem('sbg.coa.view') === 'list') setViewState('list'); }, []);
  const setView = (v: 'tree' | 'list') => { setViewState(v); localStorage.setItem('sbg.coa.view', v); };
  const toggle = (
    <div className="seg">
      <button type="button" className={view === 'tree' ? 'on' : ''} onClick={() => setView('tree')}>🌳 {tr('Tree', 'Arbre')}</button>
      <button type="button" className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>☰ {tr('List', 'Liste')}</button>
    </div>
  );
  return view === 'list' ? <ResourcePage resource="accounts" headExtra={toggle} /> : <AccountTree toggle={toggle} />;
}

function AccountTree({ toggle }: { toggle: ReactNode }) {
  const { base, href, can } = useTenant();
  const { tr, locale } = useI18n();
  const data = useApi<{ company: { legalName: string; baseCurrency: string } | null; accounts: Acc[] }>(`${base}/accounts/tree`);
  const metaReq = useApi<ResourceMeta[]>(`${base}/meta`);
  const meta = metaReq.data?.find((m) => m.name === 'accounts');
  // Expanded branches and the last consulted account are remembered per workspace on this device; first visit = collapsed.
  const OPEN_KEY = `sbg.coa.open.${base}`;
  const LAST_KEY = `sbg.coa.last.${base}`;
  const [open, setOpenState] = useState<Set<string>>(new Set(['ROOT']));
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    try { const s = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null'); if (Array.isArray(s)) setOpenState(new Set(['ROOT', ...s])); } catch { /* ignore */ }
    setLast(localStorage.getItem(LAST_KEY));
  }, [OPEN_KEY, LAST_KEY]);
  const setOpen = (s: Set<string>) => { setOpenState(s); localStorage.setItem(OPEN_KEY, JSON.stringify([...s].filter((k) => k !== 'ROOT'))); };
  const consult = (id: string) => { setLast(id); localStorage.setItem(LAST_KEY, id); };
  const lastRow = useRef<HTMLDivElement | null>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !lastRow.current) return;
    scrolled.current = true;
    lastRow.current.scrollIntoView({ block: 'center' });
  });
  const [editing, setEditing] = useState<any | null>(null);
  const [q, setQ] = useState('');
  const act = useAction();
  const cur = data.data?.company?.baseCurrency ?? 'DJF';
  const tree = useMemo(() => buildTree(data.data?.accounts ?? [], locale), [data.data, locale]);
  const canWrite = !!meta?.canWrite && can('accounting.write');
  const grand = tree.reduce((t, n) => t + n.total, 0);

  // When searching, show matching accounts with their ancestors, all expanded.
  const matches = (n: Node): boolean => !q || n.label.toLowerCase().includes(q.toLowerCase()) || n.children.some(matches);
  const bal = (v: number) => {
    if (Math.abs(v) < 0.005) return <span className="muted">{money(0, cur, locale)}</span>;
    return <>{money(Math.abs(v), cur, locale)} <span className={`drcr ${v > 0 ? 'dr' : 'cr'}`}>{v > 0 ? 'Dr' : 'Cr'}</span></>;
  };
  const flip = (k: string) => { const s = new Set(open); if (s.has(k)) s.delete(k); else s.add(k); setOpen(s); };

  async function remove(a: Acc) {
    if (!confirm(tr(`Deactivate account ${a.code} · ${a.name}?`, `Désactiver le compte ${a.code} · ${a.name} ?`))) return;
    if (await act.run(() => api(`${base}/r/accounts/${a.id}`, { method: 'DELETE' }))) await data.reload();
  }
  async function edit(a: Acc) {
    consult(a.id);
    const row = await act.run(() => api(`${base}/r/accounts/${a.id}`));
    if (row) setEditing(row);
  }

  const render = (n: Node, depth: number): ReactNode => {
    if (!matches(n)) return null;
    const folder = !n.acc || n.acc.isGroup || n.children.length > 0;
    const isOpen = !!q || open.has(n.key);
    return (
      <li key={n.key}>
        <div ref={n.key === last ? lastRow : undefined} onClick={() => n.acc && consult(n.acc.id)} className={`tree-row ${n.acc ? '' : 'type-row'} ${n.acc && !n.acc.isActive ? 'inactive' : ''} ${n.key === last ? 'last-consulted' : ''}`} style={{ paddingLeft: depth * 20 + 8 }}>
          <button type="button" className="tree-caret" onClick={() => flip(n.key)} disabled={!n.children.length} aria-label={isOpen ? 'Collapse' : 'Expand'}>
            {n.children.length ? (isOpen ? '▾' : '▸') : ''}
          </button>
          <span className="tree-icon">{folder ? (isOpen && n.children.length ? '📂' : '📁') : n.acc?.isBank ? '🏦' : n.acc?.isCash ? '💵' : '📄'}</span>
          <span className="tree-label">{n.label}{n.acc?.systemKey && <span className="chip small" title={tr('Used by automatic postings', 'Utilisé par les écritures automatiques')}>{tr('system', 'système')}</span>}</span>
          <span className="tree-actions">
            {n.acc && canWrite && <button type="button" className="link" onClick={() => edit(n.acc!)}>{tr('Edit', 'Modifier')}</button>}
            {n.acc && canWrite && !n.acc.systemKey && !n.children.length && <button type="button" className="link danger" onClick={() => remove(n.acc!)}>{tr('Delete', 'Supprimer')}</button>}
            {canWrite && (!n.acc || n.acc.isGroup) && (
              <button type="button" className="link" onClick={() => setEditing({ parentId: n.acc?.id ?? '', accountType: n.type })}>+ {tr('Add child', 'Ajouter un sous-compte')}</button>
            )}
            {n.acc && !n.acc.isGroup && <Link className="link" href={href(`reports/ledger?accountId=${n.acc.id}`)}>{tr('View ledger', 'Grand livre')}</Link>}
          </span>
          <span className="tree-bal">{bal(n.total)}</span>
        </div>
        {isOpen && n.children.length > 0 && <ul>{n.children.map((c) => render(c, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <>
      <div className="page-head">
        <h1>{tr('Chart of accounts', 'Plan comptable')}</h1>
        <div className="row">
          <input className="search" placeholder={tr('Search…', 'Rechercher…')} value={q} onChange={(e) => setQ(e.target.value)} />
          {toggle}
          {canWrite && <button onClick={() => setEditing({ accountType: 'ASSET' })}>{tr('New', 'Nouveau')}</button>}
        </div>
      </div>
      <ErrorText error={data.error || act.error} />
      <Card>
        <ul className="coa-tree">
          <li>
            <div className="tree-row root-row">
              <button type="button" className="tree-caret" onClick={() => flip('ROOT')}>{open.has('ROOT') ? '▾' : '▸'}</button>
              <span className="tree-icon">🏢</span>
              <span className="tree-label">{data.data?.company?.legalName ?? '…'}</span>
              <span className="tree-actions">
                <button type="button" className="link" onClick={() => setOpen(new Set(['ROOT', ...TYPES.map((t) => t[0]), ...(data.data?.accounts ?? []).map((a) => a.id)]))}>{tr('Expand all', 'Tout déplier')}</button>
                <button type="button" className="link" onClick={() => setOpen(new Set(['ROOT']))}>{tr('Collapse all', 'Tout replier')}</button>
              </span>
              <span className="tree-bal" title={tr('Total debits minus credits: zero when the books balance', 'Total débits moins crédits : zéro quand la comptabilité est équilibrée')}>{bal(grand)}</span>
            </div>
            {open.has('ROOT') && <ul>{tree.map((n) => render(n, 1))}</ul>}
          </li>
        </ul>
      </Card>
      {editing && meta && <ResourceForm meta={meta} row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void data.reload(); }} />}
    </>
  );
}
