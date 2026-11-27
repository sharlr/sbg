'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { DocPaper } from '@/components/DocPaper';
import { useTenant } from '@/components/TenantShell';
import { Badge, Empty, ErrorText, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, money } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

const FREQ: Record<string, [string, string]> = {
  WEEKLY: ['Weekly', 'Hebdomadaire'], MONTHLY: ['Monthly', 'Mensuelle'], QUARTERLY: ['Quarterly', 'Trimestrielle'], HALF_YEARLY: ['Half-yearly', 'Semestrielle'], YEARLY: ['Yearly', 'Annuelle'],
};
const TERMS = (d: number, tr: (en: string, fr: string) => string) => (d === 0 ? tr('Due on Receipt', 'Payable à réception') : tr(`Net ${d}`, `${d} jours net`));

/** Recurring invoices: list on the left, the selected profile on the right (Zoho-like). */
export default function RecurringInvoicesPage() {
  const { base, href, can } = useTenant();
  const { tr, L, locale } = useI18n();
  const router = useRouter();
  const sp = useSearchParams();
  const list = useApi<any[]>(`${base}/recurring-invoices`);
  const [filter, setFilter] = useState<'ALL' | 'ACTIVE' | 'STOPPED'>('ALL');
  const [q, setQ] = useState('');
  const selected = sp.get('id') ?? list.data?.[0]?.id ?? null;
  const rows = (list.data ?? []).filter((r) => (filter === 'ALL' || r.status === filter) && (!q || `${r.client} ${r.name}`.toLowerCase().includes(q.toLowerCase())));
  const select = (id: string | null) => router.replace(href(id ? `recurring-invoices?id=${id}` : 'recurring-invoices'));

  return (
    <div className="ri-split">
      <aside className="ri-list">
        <div className="ri-list-head">
          <select className="ri-filter" value={filter} onChange={(e) => setFilter(e.target.value as 'ALL')}>
            <option value="ALL">{tr('All Recurring Invoices', 'Toutes les factures récurrentes')}</option>
            <option value="ACTIVE">{tr('Active', 'Actives')}</option>
            <option value="STOPPED">{tr('Stopped', 'Arrêtées')}</option>
          </select>
          {can('sales.write') && <Link className="button ri-add" href={href('recurring-invoices/new')} title={tr('New recurring invoice', 'Nouvelle facture récurrente')}>+</Link>}
        </div>
        <input className="ri-search" placeholder={tr('Search customer or profile', 'Rechercher client ou profil')} value={q} onChange={(e) => setQ(e.target.value)} />
        <ErrorText error={list.error} />
        {list.data && !rows.length && <Empty>{tr('No recurring invoice.', 'Aucune facture récurrente.')}</Empty>}
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" className={`ri-item ${r.id === selected ? 'on' : ''}`} onClick={() => select(r.id)}>
                <span className="ri-row"><b>{r.client}</b><b>{r.total !== null ? money(r.total, r.currencyCode, locale) : '—'}</b></span>
                <span className="ri-row muted"><span>{r.name}</span><span>{L(FREQ[r.frequency])}</span></span>
                <span className="ri-row small">
                  <span className={r.status === 'ACTIVE' ? 'ri-active' : 'ri-stopped'}>{r.status === 'ACTIVE' ? tr('ACTIVE', 'ACTIVE') : tr('STOPPED', 'ARRÊTÉE')}</span>
                  <span className="muted">{r.nextDate ? `${tr('Next Invoice on', 'Prochaine le')} ${date(r.nextDate, locale)}` : r.status === 'ACTIVE' ? tr('Finished', 'Terminée') : ''}</span>
                </span>
                {r.lastError && <span className="bad-text small">⚠ {r.lastError}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="ri-list-foot"><Link href={href('recurring?tab=contracts')}>{tr('Support contract invoicing →', 'Facturation des contrats →')}</Link></div>
      </aside>
      <section className="ri-detail">
        {selected ? <ProfileDetail key={selected} id={selected} onChanged={list.reload} onDeleted={() => { void list.reload(); select(null); }} /> : (
          <div className="ri-empty">
            <h2>{tr('Recurring invoices', 'Factures récurrentes')}</h2>
            <p className="muted">{tr('Bill your customers automatically: create a profile and an invoice is made on each date.', 'Facturez automatiquement : créez un profil et une facture est générée à chaque échéance.')}</p>
            {can('sales.write') && <Link className="button" href={href('recurring-invoices/new')}>+ {tr('New recurring invoice', 'Nouvelle facture récurrente')}</Link>}
          </div>
        )}
      </section>
    </div>
  );
}

function ProfileDetail({ id, onChanged, onDeleted }: { id: string; onChanged: () => void; onDeleted: () => void }) {
  const { base, href, can } = useTenant();
  const { tr, L, locale } = useI18n();
  const router = useRouter();
  const p = useApi<any>(`${base}/recurring-invoices/${id}`);
  const [tab, setTab] = useState<'overview' | 'next' | 'activity'>('overview');
  const [childFilter, setChildFilter] = useState<'ALL' | 'UNPAID'>('ALL');
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const act = useAction();
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);
  const r = p.data;
  if (!r) return <ErrorText error={p.error} />;
  const write = can('sales.write');
  const cur = r.currencyCode;
  const today = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const children = (r.invoices as any[]).filter((d) => childFilter === 'ALL' || ['APPROVED', 'SENT', 'PARTIALLY_PAID'].includes(d.status));

  async function run(action: string) {
    setMenu(false);
    if (action === 'delete' && !confirm(tr('Delete this recurring invoice? Invoices already created are kept.', 'Supprimer cette facture récurrente ? Les factures déjà créées sont conservées.'))) return;
    if (action === 'invoice' && !confirm(tr('Create an invoice from this profile now (dated today, in addition to the schedule)?', 'Créer maintenant une facture depuis ce profil (datée d’aujourd’hui, en plus du calendrier) ?'))) return;
    const res = await act.run(() => api<any>(`${base}/recurring-invoices/${id}/${action}`, { method: 'POST' }));
    if (!res) return;
    if (action === 'delete') onDeleted();
    else if (action === 'invoice') router.push(href(`docs/invoices/${res.id}`));
    else { await p.reload(); onChanged(); }
  }
  const dueText = (d: any) => {
    if (d.status === 'PAID') return <span className="ri-paid">{tr('PAID', 'PAYÉE')}</span>;
    if (['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'].includes(d.status)) return <Badge value={d.status} />;
    const days = Math.round((new Date(d.dueDate ?? d.docDate).getTime() - today) / 86_400_000);
    return days < 0 ? <span className="ri-overdue">{tr(`OVERDUE BY ${-days} DAYS`, `EN RETARD DE ${-days} J`)}</span>
      : <span className="ri-due">{days === 0 ? tr('DUE TODAY', 'ÉCHÉANCE AUJOURD’HUI') : tr(`DUE IN ${days} DAYS`, `ÉCHÉANCE DANS ${days} J`)}</span>;
  };
  const lines = (s?: string | null) => (s ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

  return (
    <>
      <header className="ri-head">
        <h1>{r.name}</h1>
        <div className="row">
          {write && <Link className="icon-btn" href={href(`recurring-invoices/${id}`)} title={tr('Edit', 'Modifier')}>✎</Link>}
          {write && <button className="secondary" onClick={() => run('invoice')} disabled={act.busy}>{tr('Create Invoice', 'Créer une facture')}</button>}
          {write && (
            <div className="menu-wrap" ref={menuRef}>
              <button className="secondary" onClick={() => setMenu(!menu)}>{tr('More', 'Plus')} ▾</button>
              {menu && (
                <div className="menu-pop">
                  {r.status === 'ACTIVE' ? <button onClick={() => run('stop')}>{tr('Stop', 'Arrêter')}</button> : <button onClick={() => run('resume')}>{tr('Resume', 'Reprendre')}</button>}
                  <button onClick={() => router.push(href(`recurring-invoices/new?clone=${id}`))}>{tr('Clone', 'Dupliquer')}</button>
                  <button className="danger" onClick={() => run('delete')}>{tr('Delete', 'Supprimer')}</button>
                </div>
              )}
            </div>
          )}
        </div>
      </header>
      <ErrorText error={act.error} />
      {r.lastError && <p className="error">⚠ {r.lastError}</p>}
      <div className="tabs" role="tablist">
        {([['overview', tr('Overview', 'Aperçu')], ['next', tr('Next Invoice', 'Prochaine facture')], ['activity', tr('Recent Activities', 'Activités récentes')]] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="ri-overview">
          <div className="ri-left">
            <div className="ri-section-title">{r.client?.legalName}</div>
            <div className="ri-customer">
              <span className="ri-avatar">👤</span>
              <div>
                <Link href={href(`clients/${r.clientId}`)}>{r.client?.legalName}</Link>
                {r.client?.email && <div className="small">{r.client.email}</div>}
                {r.client?.phone && <div className="small">☏ {r.client.phone}</div>}
              </div>
            </div>
            <div className="ri-section-title">{tr('DETAILS', 'DÉTAILS')}</div>
            <dl className="ri-dl">
              <dt>{tr('Profile Status:', 'Statut :')}</dt><dd><span className={`ri-pill ${r.status === 'ACTIVE' ? 'on' : ''}`}>{r.status === 'ACTIVE' ? tr('Active', 'Active') : tr('Stopped', 'Arrêtée')}</span></dd>
              <dt>{tr('Start Date:', 'Début :')}</dt><dd>{date(r.startDate, locale)}</dd>
              <dt>{tr('End Date:', 'Fin :')}</dt><dd>{r.endDate ? date(r.endDate, locale) : tr('Never Expires', 'Sans fin')}</dd>
              <dt>{tr('Payment Terms:', 'Conditions :')}</dt><dd>{TERMS(r.paymentTermsDays, tr)}</dd>
              {r.reference && <><dt>{tr('Order Number:', 'N° de commande :')}</dt><dd>{r.reference}</dd></>}
            </dl>
            <div className="ri-note">ⓘ {tr('Recurring Invoice preference has been set to', 'La préférence de la facture récurrente est')} “{r.createAs === 'DRAFT' ? tr('Create invoices as drafts', 'Créer en brouillon') : tr('Create invoices and submit them for approval', 'Créer et soumettre à approbation')}”</div>
            <div className="ri-section-title">{tr('ADDRESS', 'ADRESSE')}</div>
            <div className="small">{tr('Billing Address', 'Adresse de facturation')}</div>
            <div className="ri-address">{[...lines(r.client?.address), r.client?.city, r.client?.country].filter(Boolean).map((l, i) => <div key={i}>{l}</div>)}</div>
            {r.notes && <><div className="ri-section-title">{tr('CUSTOMER NOTES', 'NOTES CLIENT')}</div><div className="pre-wrap small">{r.notes}</div></>}
            {r.terms && <><div className="ri-section-title">{tr('TERMS & CONDITIONS', 'CONDITIONS GÉNÉRALES')}</div><div className="pre-wrap small">{r.terms}</div></>}
          </div>
          <div className="ri-right">
            <div className="ri-stats">
              <div><span>{tr('Invoice Amount', 'Montant de la facture')}</span><b>{r.total !== null ? money(r.total, cur, locale) : '—'}</b></div>
              <div><span>{tr('Next Invoice Date', 'Prochaine facture')}</span><b className="link-color">{r.nextDate ? date(r.nextDate, locale) : '—'}</b></div>
              <div><span>{tr('Recurring Period', 'Périodicité')}</span><b>{L(FREQ[r.frequency])}</b></div>
            </div>
            <div className="ri-children-head">
              <select value={childFilter} onChange={(e) => setChildFilter(e.target.value as 'ALL')}>
                <option value="ALL">{tr('All Child Invoices', 'Toutes les factures')}</option>
                <option value="UNPAID">{tr('Unpaid Child Invoices', 'Factures impayées')}</option>
              </select>
              <span className="small">{tr('Unpaid Invoices :', 'Impayées :')} <b className="link-color">{money(r.unpaid, cur, locale)}</b></span>
            </div>
            {!children.length ? <Empty>{r.invoices.length ? tr('No unpaid invoice.', 'Aucune facture impayée.') : tr('The first invoice is created on the start date.', 'La première facture est créée à la date de début.')}</Empty> : (
              <ul className="ri-children">
                {children.map((d) => (
                  <li key={d.id}>
                    <div>
                      <div>{r.client?.legalName}</div>
                      <div className="small"><Link href={href(`docs/invoices/${d.id}`)}>{d.number}</Link> <span className="muted">| {date(d.docDate, locale)}</span>{!d.recurringDate && <span className="muted"> · {tr('extra', 'hors calendrier')}</span>}</div>
                    </div>
                    <div className="ri-child-right">
                      <div>{money(d.total, d.currencyCode, locale)}</div>
                      <div className="small">{dueText(d)}</div>
                      {can('payments.write') && ['APPROVED', 'SENT', 'PARTIALLY_PAID'].includes(d.status) && (
                        <Link className="button ri-pay" href={href(`payments/new?direction=IN&party=${r.clientId}&doc=${d.id}&amount=${d.balance}&currency=${d.currencyCode}`)}>{tr('Record Payment', 'Enregistrer un paiement')}</Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="muted small">{tr('Total Count:', 'Total :')} {children.length}</div>
          </div>
        </div>
      )}

      {tab === 'next' && (
        <div className="ri-next">
          {r.preview ? (
            <>
              <p className="muted">{r.nextDate
                ? tr(`This invoice will be created on ${date(r.nextDate, locale)} (number given on creation).`, `Cette facture sera créée le ${date(r.nextDate, locale)} (numéro attribué à la création).`)
                : tr('No further invoice is scheduled for this profile.', 'Aucune autre facture n’est prévue pour ce profil.')}</p>
              <DocPaper kind="invoices" doc={r.preview} />
            </>
          ) : <Empty>{tr('Preview unavailable: open the profile and save it again.', 'Aperçu indisponible : ouvrez le profil et enregistrez-le de nouveau.')}</Empty>}
        </div>
      )}

      {tab === 'activity' && (
        <ul className="ri-activity">
          {(r.activities as any[]).map((a) => (
            <li key={a.id}>
              <span className="muted small">{date(a.at, locale, true)}</span>
              <span>
                {({ CREATE: tr('Recurring invoice created', 'Facture récurrente créée'), UPDATE: tr('Recurring invoice updated', 'Facture récurrente modifiée'), STOP: tr('Recurring invoice stopped', 'Facture récurrente arrêtée'), RESUME: tr('Recurring invoice resumed', 'Facture récurrente reprise'), GENERATE: tr('Invoice created on schedule', 'Facture créée selon le calendrier'), MANUAL: tr('Invoice created manually', 'Facture créée manuellement'), DELETE: tr('Deleted', 'Supprimée') } as Record<string, string>)[a.action] ?? a.action}
                {a.data?.number && <> — <b>{a.data.number}</b> {a.data.total !== undefined && money(a.data.total, cur, locale)}</>}
                {a.by && <span className="muted small"> · {tr('by', 'par')} {a.by}</span>}
              </span>
            </li>
          ))}
          {!r.activities.length && <Empty />}
        </ul>
      )}
    </>
  );
}
