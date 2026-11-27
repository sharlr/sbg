'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { ResourcePage } from '@/components/ResourcePage';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, Empty, ErrorText, Modal, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { date, money, today } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Occ {
  id: string; dueDate: string; status: string; amount: string | null; note: string | null; label: string; overdue: boolean; dueSoon: boolean;
  expenseId: string | null; journalEntryId: string | null; recordedAt: string | null;
  entry: { id: string; kind: 'EXPENSE' | 'INCOME'; name: string; amount: string | null; currencyCode: string; frequency: string; payAccountId: string | null; party: string | null; account: string; payAccount: string | null };
}

export default function RecurringPage() {
  const { can } = useTenant();
  const { tr } = useI18n();
  const sp = useSearchParams();
  const money_ = can('expenses.read', 'expenses.write', 'expenses.approve', 'payments.read', 'payments.write');
  const tabs: [string, string][] = [
    ...(money_ ? [['entries', tr('Due & upcoming', 'À venir & échus')], ['schedules', tr('Recurring expenses & income', 'Dépenses & revenus récurrents')], ['history', tr('History', 'Historique')]] as [string, string][] : []),
    ...(can('sales.write') ? [['contracts', tr('Contract invoices', 'Factures de contrats')]] as [string, string][] : []),
  ];
  const [tab, setTab] = useState(sp.get('tab') && tabs.some((t) => t[0] === sp.get('tab')) ? sp.get('tab')! : tabs[0]?.[0]);
  return (
    <>
      <div className="page-head"><h1>{tr('Recurring', 'Récurrent')}</h1></div>
      <div className="tabs" role="tablist">
        {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === 'entries' && <DueList status="PENDING" />}
      {tab === 'history' && <DueList status="DONE" />}
      {tab === 'schedules' && (
        <>
          <p className="muted">{tr(
            'Rent you pay or receive, subscriptions, utility bills… Each period appears in “Due & upcoming” a few days ahead (and in the 🔔 bell) so you record it or skip it. Leave the amount empty when it changes every time.',
            'Loyers payés ou reçus, abonnements, factures d’électricité… Chaque période apparaît dans « À venir & échus » quelques jours avant (et dans la cloche 🔔) pour l’enregistrer ou l’ignorer. Laissez le montant vide s’il change à chaque fois.',
          )}</p>
          <ResourcePage resource="recurring-entries" embedded />
        </>
      )}
      {tab === 'contracts' && <ContractInvoices />}
    </>
  );
}

function DueList({ status }: { status: 'PENDING' | 'DONE' }) {
  const { base, can, href } = useTenant();
  const { tr, locale } = useI18n();
  const list = useApi<Occ[]>(`${base}/recurring/due?status=${status}`);
  const [recording, setRecording] = useState<Occ | null>(null);
  const act = useAction();

  async function skip(o: Occ) {
    const note = prompt(tr(`Skip “${o.entry.name} — ${o.label}”? Optional reason:`, `Ignorer « ${o.entry.name} — ${o.label} » ? Motif (facultatif) :`));
    if (note === null) return;
    if (await act.run(() => api(`${base}/recurring/due/${o.id}/skip`, { method: 'POST', body: note ? { note } : {} }))) await list.reload();
  }
  async function reopen(o: Occ) {
    const msg = o.status === 'RECORDED'
      ? tr('Undo this entry? Income is reversed in the books; a pending expense is rejected (an approved one is cancelled).', 'Annuler cette saisie ? Un revenu est contre-passé ; une dépense en attente est rejetée (une dépense approuvée est annulée).')
      : tr('Put this period back to pending?', 'Remettre cette période en attente ?');
    if (!confirm(msg)) return;
    if (await act.run(() => api(`${base}/recurring/due/${o.id}/reopen`, { method: 'POST' }))) await list.reload();
  }

  const rows = list.data ?? [];
  const dueNow = rows.filter((o) => o.overdue || o.dueSoon);
  const later = rows.filter((o) => !o.overdue && !o.dueSoon);
  const canDo = (o: Occ) => can(o.entry.kind === 'EXPENSE' ? 'expenses.write' : 'payments.write');

  const table = (items: Occ[]) => (
    <div className="table-wrap">
      <table>
        <thead><tr><th>{tr('Due', 'Échéance')}</th><th>{tr('Entry', 'Écriture')}</th><th>{tr('Type', 'Type')}</th><th>{tr('Supplier / client', 'Fournisseur / client')}</th><th className="num">{tr('Amount', 'Montant')}</th><th>{tr('Status', 'Statut')}</th><th /></tr></thead>
        <tbody>{items.map((o) => (
          <tr key={o.id} className={o.overdue ? 'row-late' : ''}>
            <td className="nowrap">{date(o.dueDate, locale)}{o.overdue && <div className="bad-text small">{tr('Overdue', 'En retard')}</div>}</td>
            <td><div className="u-name">{o.entry.name}</div><div className="muted small">{o.label}</div></td>
            <td><span className={`verb ${o.entry.kind === 'EXPENSE' ? 'bad' : 'ok'}`}>{o.entry.kind === 'EXPENSE' ? tr('Expense', 'Dépense') : tr('Income', 'Revenu')}</span></td>
            <td>{o.entry.party ?? <span className="muted">—</span>}</td>
            <td className="num">{o.amount ?? o.entry.amount ? money(o.amount ?? o.entry.amount, o.entry.currencyCode, locale) : <span className="muted">{tr('to enter', 'à saisir')}</span>}</td>
            <td>
              <Badge value={o.status} />
              {o.note && <div className="muted small">{o.note}</div>}
              {o.expenseId && <div className="small"><Link href={href(`expenses?id=${o.expenseId}`)}>{tr('Expense', 'Dépense')}</Link></div>}
              {o.journalEntryId && <div className="small"><Link href={href(`journals?id=${o.journalEntryId}`)}>{tr('Entry', 'Écriture')}</Link></div>}
            </td>
            <td className="actions">
              {o.status === 'PENDING' && canDo(o) && <button className="link" onClick={() => setRecording(o)}>✓ {tr('Record', 'Enregistrer')}</button>}
              {o.status === 'PENDING' && canDo(o) && <button className="link" onClick={() => skip(o)}>{tr('Skip', 'Ignorer')}</button>}
              {o.status !== 'PENDING' && canDo(o) && <button className="link danger" onClick={() => reopen(o)}>{tr('Undo', 'Annuler')}</button>}
            </td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );

  return (
    <>
      <ErrorText error={list.error || act.error} />
      {status === 'PENDING' ? (
        <>
          <Card title={tr(`Due now (${dueNow.length})`, `À traiter (${dueNow.length})`)}>
            {list.data && !dueNow.length ? <Empty>{tr('Nothing due. 🎉', 'Rien d’échu. 🎉')}</Empty> : table(dueNow)}
          </Card>
          <Card title={tr('Coming up (next 5 weeks)', 'Prochainement (5 semaines)')}>
            {list.data && !later.length ? <Empty>{tr('Nothing scheduled. Add recurring expenses or income in the next tab.', 'Rien de prévu. Ajoutez des dépenses ou revenus récurrents dans l’onglet suivant.')}</Empty> : table(later)}
          </Card>
        </>
      ) : <Card>{list.data && !rows.length ? <Empty /> : table(rows)}</Card>}
      {recording && <RecordModal occ={recording} onClose={() => setRecording(null)} onDone={() => { setRecording(null); void list.reload(); }} />}
    </>
  );
}

function RecordModal({ occ, onClose, onDone }: { occ: Occ; onClose: () => void; onDone: () => void }) {
  const { base, ctx, can } = useTenant();
  const { tr } = useI18n();
  const accounts = useApi<{ id: string; label: string }[]>(`${base}/r/payment-accounts/options`);
  const [payAccountId, setPay] = useState(occ.entry.payAccountId ?? '');
  const act = useAction();
  const isExpense = occ.entry.kind === 'EXPENSE';
  const foreign = occ.entry.currencyCode !== (ctx.company?.baseCurrency ?? 'DJF');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const body: Record<string, unknown> = { date: f.date, payAccountId, ...(f.amount && { amount: f.amount }), ...(f.rate && { rate: f.rate }), ...(f.note && { note: f.note }) };
    if (isExpense && f.approve === 'on') body.approve = true;
    if (await act.run(() => api(`${base}/recurring/due/${occ.id}/record`, { method: 'POST', body }))) onDone();
  }

  return (
    <Modal title={`${occ.entry.name} — ${occ.label}`} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">{isExpense
          ? tr(`Creates an expense on ${occ.entry.account}${occ.entry.party ? ` for ${occ.entry.party}` : ''}.`, `Crée une dépense sur ${occ.entry.account}${occ.entry.party ? ` pour ${occ.entry.party}` : ''}.`)
          : tr(`Posts the income to ${occ.entry.account}${occ.entry.party ? ` from ${occ.entry.party}` : ''}.`, `Comptabilise le revenu sur ${occ.entry.account}${occ.entry.party ? ` de ${occ.entry.party}` : ''}.`)}</p>
        <div className="grid2">
          <label>{tr('Amount', 'Montant')} ({occ.entry.currencyCode}) *<input name="amount" inputMode="decimal" defaultValue={occ.entry.amount ? String(Number(occ.entry.amount)) : ''} required autoFocus={!occ.entry.amount} /></label>
          <label>{tr('Date', 'Date')} *<input type="date" name="date" defaultValue={occ.dueDate.slice(0, 10) > today() ? today() : occ.dueDate.slice(0, 10)} required /></label>
          <label>{isExpense ? tr('Paid from', 'Payé depuis') : tr('Received into', 'Encaissé sur')} *
            <select value={payAccountId} onChange={(e) => setPay(e.target.value)} required>
              <option value="">—</option>
              {accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          {foreign && <label>{tr(`Rate (1 ${occ.entry.currencyCode} = ? ${ctx.company?.baseCurrency})`, `Taux (1 ${occ.entry.currencyCode} = ? ${ctx.company?.baseCurrency})`)} *<input name="rate" inputMode="decimal" required /></label>}
          <label>{tr('Note (e.g. bill number)', 'Note (ex. n° de facture)')}<input name="note" maxLength={300} /></label>
        </div>
        {isExpense && can('expenses.approve') && (
          <label className="check"><input type="checkbox" name="approve" /> {tr('Approve and post now (otherwise it waits in Expenses for approval)', 'Approuver et comptabiliser maintenant (sinon en attente dans Dépenses)')}</label>
        )}
        <ErrorText error={act.error} />
        <div className="row end">
          <button type="button" className="secondary" onClick={onClose}>{tr('Cancel', 'Annuler')}</button>
          <button disabled={act.busy}>{tr('Record', 'Enregistrer')}</button>
        </div>
      </form>
    </Modal>
  );
}

function ContractInvoices() {
  const { base, href } = useTenant();
  const { tr } = useI18n();
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [result, setResult] = useState<{ created: string[]; skipped: { contract: string; reason: string }[] } | null>(null);
  const act = useAction();

  async function generate() {
    const r = await act.run(() => api(`${base}/contracts/generate-invoices`, { method: 'POST', body: { period } }));
    if (r) setResult(r);
  }

  return (
    <>
      <Card title={tr('Recurring support invoices', 'Facturation récurrente des contrats')}>
        <p className="muted">{tr(
          'Generates one invoice per active support contract for the chosen period. Each contract can only be invoiced once per period; generated invoices wait for management approval.',
          'Génère une facture par contrat actif pour la période choisie. Un contrat ne peut être facturé qu’une fois par période ; les factures générées attendent l’approbation de la direction.',
        )}</p>
        <div className="row">
          <label>{tr('Period', 'Période')}<input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
          <button onClick={generate} disabled={act.busy}>{tr('Generate invoices', 'Générer les factures')}</button>
          <Link href={href('r/contracts')}>{tr('Manage contracts', 'Gérer les contrats')}</Link>
        </div>
        <ErrorText error={act.error} />
      </Card>
      {result && (
        <Card title={tr('Result', 'Résultat')}>
          <p className="ok">{tr('Created', 'Créées')}: {result.created.length ? result.created.join(', ') : '—'}</p>
          {result.skipped.length > 0 && <ul>{result.skipped.map((s, i) => <li key={i} className="muted">{s.contract}: {s.reason}</li>)}</ul>}
          {result.created.length > 0 && <Link href={href('docs/invoices?status=PENDING_APPROVAL')}>{tr('Review & approve', 'Vérifier & approuver')}</Link>}
        </Card>
      )}
    </>
  );
}
