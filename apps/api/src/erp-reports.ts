import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { D, Dec, ZERO } from './accounting';
import { AuthGuard } from './auth';
import { bad, db, has, id, need, notFound, plain, todayUtc } from './erp-core';
import { schedules, summarize } from './erp-field';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

type ColType = 'text' | 'money' | 'number' | 'date' | 'badge';
interface Column { key: string; label: [string, string]; type?: ColType }
const col = (key: string, en: string, fr: string, type: ColType = 'text'): Column => ({ key, label: [en, fr], type });
interface Report { title: [string, string]; columns: Column[]; rows: any[]; totals?: Record<string, unknown>; note?: [string, string] }

const Params = z.object({
  from: z.coerce.date().optional(), to: z.coerce.date().optional(), asOf: z.coerce.date().optional(),
  accountId: z.string().uuid().optional(), clientId: z.string().uuid().optional(), supplierId: z.string().uuid().optional(),
}).passthrough();

const sum = (rows: any[], key: string) => rows.reduce((s, r) => s.add(r[key] ?? 0), ZERO);
const yearStart = () => new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
const daysBetween = (a: Date, b: Date) => Math.floor((a.getTime() - b.getTime()) / 86_400_000);

const FINANCIAL = new Set([
  'trial-balance', 'profit-loss', 'balance-sheet', 'ledger', 'cash-flow', 'ar-aging', 'ap-aging', 'customer-ledger', 'supplier-ledger',
  'tax', 'cogs', 'gross-profit', 'client-profitability',
]);
const OPERATIONAL = new Set(['employees', 'inventory-valuation', 'suppliers', 'visits']);

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class ReportsController {
  @Get('reports/:name')
  async report(@Req() req: AppRequest, @Param('name') name: string, @Query() query: unknown): Promise<Report> {
    if (FINANCIAL.has(name)) need(req, 'reports.financial');
    else if (OPERATIONAL.has(name)) need(req, 'reports.operational', 'reports.financial', ...(name === 'inventory-valuation' ? ['inventory.read'] : []));
    else throw notFound();
    const p = parse(Params, query);
    const from = p.from ?? yearStart();
    const to = p.to ?? todayUtc();
    const tdb = db(req);
    const accountRows = (sql: Promise<any[]>) => sql.then((rows) => rows.map((r) => ({ ...r, _drill: { report: 'ledger', accountId: r.id } })));

    switch (name) {
      case 'trial-balance': {
        const rows = await accountRows(tdb.$queryRaw<any[]>`
          SELECT a.id, a.code, a.name, a.account_type AS type,
            coalesce(sum(CASE WHEN e.entry_date < ${from} THEN l.debit - l.credit END), 0) AS opening,
            coalesce(sum(CASE WHEN e.entry_date >= ${from} THEN l.debit END), 0) AS debit,
            coalesce(sum(CASE WHEN e.entry_date >= ${from} THEN l.credit END), 0) AS credit
          FROM chart_of_accounts a
          LEFT JOIN journal_entry_lines l ON l.account_id = a.id
          LEFT JOIN journal_entries e ON e.id = l.entry_id AND e.entry_date <= ${to}
          WHERE e.id IS NOT NULL OR l.id IS NULL
          GROUP BY a.id ORDER BY a.code`);
        const out = rows.map((r) => ({ ...r, closing: D(r.opening).add(r.debit).sub(r.credit) }))
          .filter((r) => !(D(r.opening).isZero() && D(r.debit).isZero() && D(r.credit).isZero()));
        return {
          title: ['Trial balance', 'Balance générale'], rows: plain(out),
          columns: [col('code', 'Account', 'Compte'), col('name', 'Name', 'Intitulé'), col('opening', 'Opening', 'Ouverture', 'money'),
            col('debit', 'Debit', 'Débit', 'money'), col('credit', 'Credit', 'Crédit', 'money'), col('closing', 'Closing', 'Clôture', 'money')],
          totals: plain({ debit: sum(out, 'debit'), credit: sum(out, 'credit'), closing: sum(out, 'closing') }),
        };
      }

      case 'profit-loss': {
        const rows = await accountRows(tdb.$queryRaw<any[]>`
          SELECT a.id, a.code, a.name, a.account_type AS type, a.system_key AS "systemKey",
            coalesce(sum(CASE WHEN a.account_type = 'INCOME' THEN l.credit - l.debit ELSE l.debit - l.credit END), 0) AS amount
          FROM chart_of_accounts a
          JOIN journal_entry_lines l ON l.account_id = a.id
          JOIN journal_entries e ON e.id = l.entry_id AND e.entry_date BETWEEN ${from} AND ${to}
          WHERE a.account_type IN ('INCOME', 'EXPENSE')
          GROUP BY a.id ORDER BY a.account_type DESC, a.code`);
        const income = rows.filter((r) => r.type === 'INCOME');
        const expense = rows.filter((r) => r.type === 'EXPENSE');
        const revenue = sum(income, 'amount');
        const expenses = sum(expense, 'amount');
        const sales = sum(income.filter((r) => ['SALES_GOODS', 'SALES_SERVICES'].includes(r.systemKey)), 'amount');
        const cogs = sum(expense.filter((r) => r.systemKey === 'COGS'), 'amount');
        return {
          title: ['Profit and loss', 'Compte de résultat'],
          columns: [col('section', 'Section', 'Rubrique', 'badge'), col('code', 'Account', 'Compte'), col('name', 'Name', 'Intitulé'), col('amount', 'Amount', 'Montant', 'money')],
          rows: plain([...income.map((r) => ({ ...r, section: 'INCOME' })), ...expense.map((r) => ({ ...r, section: 'EXPENSE' }))]),
          totals: plain({ revenue, expenses, grossProfit: sales.sub(cogs), netProfit: revenue.sub(expenses) }),
        };
      }

      case 'balance-sheet': {
        const asOf = p.asOf ?? to;
        const rows = await accountRows(tdb.$queryRaw<any[]>`
          SELECT a.id, a.code, a.name, a.account_type AS type,
            coalesce(sum(CASE WHEN a.account_type IN ('ASSET', 'EXPENSE') THEN l.debit - l.credit ELSE l.credit - l.debit END), 0) AS amount
          FROM chart_of_accounts a
          JOIN journal_entry_lines l ON l.account_id = a.id
          JOIN journal_entries e ON e.id = l.entry_id AND e.entry_date <= ${asOf}
          GROUP BY a.id ORDER BY a.code`);
        const by = (t: string) => rows.filter((r) => r.type === t);
        const earnings = sum(by('INCOME'), 'amount').sub(sum(by('EXPENSE'), 'amount'));
        const assets = sum(by('ASSET'), 'amount');
        const liabilities = sum(by('LIABILITY'), 'amount');
        const equity = sum(by('EQUITY'), 'amount').add(earnings);
        return {
          title: ['Balance sheet', 'Bilan'],
          columns: [col('type', 'Section', 'Rubrique', 'badge'), col('code', 'Account', 'Compte'), col('name', 'Name', 'Intitulé'), col('amount', 'Amount', 'Montant', 'money')],
          rows: plain([...by('ASSET'), ...by('LIABILITY'), ...by('EQUITY'),
            { type: 'EQUITY', code: '—', name: 'Current earnings (unclosed result)', amount: earnings }]),
          totals: plain({ assets, liabilitiesAndEquity: liabilities.add(equity), difference: assets.sub(liabilities).sub(equity) }),
        };
      }

      case 'ledger': case 'customer-ledger': case 'supplier-ledger': {
        let accountId = p.accountId;
        const party = name === 'customer-ledger' ? p.clientId : name === 'supplier-ledger' ? p.supplierId : undefined;
        if (name !== 'ledger') {
          if (!party) return { title: ['Select a party', 'Choisissez un tiers'], columns: [], rows: [] };
          accountId = (await tdb.account.findUnique({ where: { systemKey: name === 'customer-ledger' ? 'AR' : 'AP' } }))?.id;
        }
        if (!accountId) return { title: ['Select an account', 'Choisissez un compte'], columns: [], rows: [] };
        const acc = await tdb.account.findUnique({ where: { id: accountId } });
        if (!acc) throw notFound();
        const clientId = name === 'customer-ledger' ? party ?? null : null;
        const supplierId = name === 'supplier-ledger' ? party ?? null : null;
        const [open] = await tdb.$queryRaw<{ bal: Dec }[]>`
          SELECT coalesce(sum(l.debit - l.credit), 0) AS bal FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
          WHERE l.account_id = ${accountId}::uuid AND e.entry_date < ${from}
            AND (${clientId}::uuid IS NULL OR l.client_id = ${clientId}::uuid) AND (${supplierId}::uuid IS NULL OR l.supplier_id = ${supplierId}::uuid)`;
        const lines = await tdb.$queryRaw<any[]>`
          SELECT e.entry_date AS date, e.number, e.memo, e.source_type AS "sourceType", e.source_id AS "sourceId", e.id AS "entryId",
            l.debit, l.credit, l.currency_code AS currency, l.fx_amount AS "fxAmount", l.description
          FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
          WHERE l.account_id = ${accountId}::uuid AND e.entry_date BETWEEN ${from} AND ${to}
            AND (${clientId}::uuid IS NULL OR l.client_id = ${clientId}::uuid) AND (${supplierId}::uuid IS NULL OR l.supplier_id = ${supplierId}::uuid)
          ORDER BY e.entry_date, e.number`;
        let bal = D(open.bal);
        const rows = lines.map((l) => {
          bal = bal.add(l.debit).sub(l.credit);
          return { ...l, balance: bal, _source: { type: l.sourceType, id: l.sourceId, entryId: l.entryId } };
        });
        return {
          title: [`Ledger ${acc.code} ${acc.name}`, `Grand livre ${acc.code} ${acc.name}`],
          columns: [col('date', 'Date', 'Date', 'date'), col('number', 'Entry', 'Écriture'), col('memo', 'Memo', 'Libellé'),
            col('debit', 'Debit', 'Débit', 'money'), col('credit', 'Credit', 'Crédit', 'money'), col('balance', 'Balance', 'Solde', 'money')],
          rows: plain(rows), totals: plain({ opening: open.bal, closing: bal }),
        };
      }

      case 'cash-flow': {
        const rows = await tdb.$queryRaw<any[]>`
          SELECT e.source_type AS "sourceType",
            coalesce(sum(l.debit), 0) AS inflow, coalesce(sum(l.credit), 0) AS outflow, coalesce(sum(l.debit - l.credit), 0) AS net
          FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
          JOIN chart_of_accounts a ON a.id = l.account_id AND (a.is_bank OR a.is_cash)
          WHERE e.entry_date BETWEEN ${from} AND ${to} AND e.source_type <> 'TRANSFER'
          GROUP BY e.source_type ORDER BY e.source_type`;
        const [open] = await tdb.$queryRaw<{ bal: Dec }[]>`
          SELECT coalesce(sum(l.debit - l.credit), 0) AS bal FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id
          JOIN chart_of_accounts a ON a.id = l.account_id AND (a.is_bank OR a.is_cash) WHERE e.entry_date < ${from}`;
        const net = sum(rows, 'net');
        return {
          title: ['Cash flow (direct, by source)', 'Flux de trésorerie (direct, par origine)'],
          columns: [col('sourceType', 'Source', 'Origine', 'badge'), col('inflow', 'Inflow', 'Entrées', 'money'), col('outflow', 'Outflow', 'Sorties', 'money'), col('net', 'Net', 'Net', 'money')],
          rows: plain(rows), totals: plain({ openingCash: open.bal, netChange: net, closingCash: D(open.bal).add(net) }),
          note: ['Internal transfers between bank/cash accounts are excluded.', 'Les virements internes sont exclus.'],
        };
      }

      case 'ar-aging': case 'ap-aging': {
        const isAr = name === 'ar-aging';
        const asOf = p.asOf ?? to;
        const docs = await tdb.document.findMany({
          where: { docType: isAr ? 'INVOICE' : 'PURCHASE', status: { in: isAr ? ['APPROVED', 'SENT', 'PARTIALLY_PAID'] : ['POSTED', 'PARTIALLY_PAID'] }, docDate: { lte: asOf } },
          include: { client: { select: { legalName: true } }, supplier: { select: { name: true } } },
        });
        const buckets = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90plus'] as const;
        const byParty = new Map<string, any>();
        for (const d of docs) {
          const party = isAr ? d.client!.legalName : d.supplier!.name;
          const row = byParty.get(party) ?? { party, total: ZERO, ...Object.fromEntries(buckets.map((b) => [b, ZERO])) };
          const open = d.total.sub(d.paidAmount).mul(d.rate).toDecimalPlaces(2);
          const late = daysBetween(asOf, d.dueDate ?? d.docDate);
          const b = late <= 0 ? 'current' : late <= 30 ? 'd1_30' : late <= 60 ? 'd31_60' : late <= 90 ? 'd61_90' : 'd90plus';
          row[b] = row[b].add(open);
          row.total = row.total.add(open);
          byParty.set(party, row);
        }
        const rows = [...byParty.values()].sort((a, b) => b.total.comparedTo(a.total));
        return {
          title: isAr ? ['Accounts receivable aging', 'Balance âgée clients'] : ['Accounts payable aging', 'Balance âgée fournisseurs'],
          columns: [col('party', isAr ? 'Client' : 'Supplier', isAr ? 'Client' : 'Fournisseur'), col('current', 'Not due', 'Non échu', 'money'),
            col('d1_30', '1–30 days', '1–30 j', 'money'), col('d31_60', '31–60', '31–60 j', 'money'), col('d61_90', '61–90', '61–90 j', 'money'),
            col('d90plus', '90+', '90+ j', 'money'), col('total', 'Total', 'Total', 'money')],
          rows: plain(rows), totals: plain(Object.fromEntries([...buckets, 'total'].map((k) => [k, sum(rows, k)]))),
          note: ['Open balances in base currency at document rate.', 'Soldes ouverts en devise de base au taux du document.'],
        };
      }

      case 'tax': {
        const rows = await accountRows(tdb.$queryRaw<any[]>`
          SELECT a.id, a.code, a.name, a.system_key AS "systemKey", coalesce(sum(l.credit - l.debit), 0) AS amount
          FROM chart_of_accounts a JOIN journal_entry_lines l ON l.account_id = a.id
          JOIN journal_entries e ON e.id = l.entry_id AND e.entry_date BETWEEN ${from} AND ${to}
          WHERE a.system_key IN ('VAT_OUT', 'VAT_IN') GROUP BY a.id ORDER BY a.code`);
        return {
          title: ['Tax report (VAT)', 'Déclaration de TVA'],
          columns: [col('code', 'Account', 'Compte'), col('name', 'Name', 'Intitulé'), col('amount', 'Credit − debit', 'Crédit − débit', 'money')],
          rows: plain(rows), totals: plain({ netPayable: sum(rows, 'amount') }),
        };
      }

      case 'inventory-valuation': {
        const rows = await tdb.$queryRaw<any[]>`
          SELECT i.code, i.name, w.code AS warehouse, b.qty, b.value, CASE WHEN b.qty > 0 THEN round(b.value / b.qty, 4) ELSE 0 END AS "avgCost"
          FROM stock_balances b JOIN items i ON i.id = b.item_id JOIN warehouses w ON w.id = b.warehouse_id
          WHERE b.qty <> 0 OR b.value <> 0 ORDER BY i.code, w.code`;
        return {
          title: ['Inventory valuation (weighted average)', 'Valorisation du stock (CMUP)'],
          columns: [col('code', 'Item', 'Article'), col('name', 'Name', 'Désignation'), col('warehouse', 'Warehouse', 'Entrepôt'),
            col('qty', 'Qty', 'Qté', 'number'), col('avgCost', 'Avg cost', 'Coût moyen', 'money'), col('value', 'Value', 'Valeur', 'money')],
          rows: plain(rows), totals: plain({ value: sum(rows, 'value') }),
        };
      }

      case 'cogs': {
        const rows = await tdb.$queryRaw<any[]>`
          SELECT i.code, i.name, sum(dl.qty) AS qty, sum(round(dl.qty * dl.unit_cost, 2)) AS cost
          FROM delivery_note_items dl JOIN delivery_notes d ON d.id = dl.delivery_id AND d.status = 'POSTED'
          JOIN items i ON i.id = dl.item_id WHERE d.delivery_date BETWEEN ${from} AND ${to}
          GROUP BY i.id ORDER BY cost DESC`;
        return {
          title: ['Cost of goods sold', 'Coût des marchandises vendues'],
          columns: [col('code', 'Item', 'Article'), col('name', 'Name', 'Désignation'), col('qty', 'Qty delivered', 'Qté livrée', 'number'), col('cost', 'Cost', 'Coût', 'money')],
          rows: plain(rows), totals: plain({ cost: sum(rows, 'cost') }),
        };
      }

      case 'gross-profit': {
        const rows = await tdb.$queryRaw<any[]>`
          WITH sales AS (
            SELECT dl.item_id, sum(round(dl.net_amount * d.rate, 2)) AS revenue, sum(dl.qty) AS qty_sold
            FROM document_lines dl JOIN documents d ON d.id = dl.document_id
            WHERE d.doc_type = 'INVOICE' AND d.status IN ('APPROVED','SENT','PARTIALLY_PAID','PAID') AND d.doc_date BETWEEN ${from} AND ${to}
            GROUP BY dl.item_id),
          costs AS (
            SELECT dl.item_id, sum(round(dl.qty * dl.unit_cost, 2)) AS cogs
            FROM delivery_note_items dl JOIN delivery_notes n ON n.id = dl.delivery_id AND n.status = 'POSTED'
            WHERE n.delivery_date BETWEEN ${from} AND ${to} GROUP BY dl.item_id)
          SELECT coalesce(i.code, '—') AS code, coalesce(i.name, 'Services / free-text lines') AS name,
            coalesce(s.qty_sold, 0) AS qty, coalesce(s.revenue, 0) AS revenue, coalesce(c.cogs, 0) AS cogs,
            coalesce(s.revenue, 0) - coalesce(c.cogs, 0) AS profit
          FROM sales s FULL JOIN costs c ON c.item_id = s.item_id
          LEFT JOIN items i ON i.id = coalesce(s.item_id, c.item_id)
          ORDER BY profit DESC`;
        return {
          title: ['Gross profit by product', 'Marge brute par produit'],
          columns: [col('code', 'Item', 'Article'), col('name', 'Name', 'Désignation'), col('qty', 'Qty sold', 'Qté vendue', 'number'),
            col('revenue', 'Revenue', "Chiffre d'affaires", 'money'), col('cogs', 'COGS', 'CMV', 'money'), col('profit', 'Gross profit', 'Marge brute', 'money')],
          rows: plain(rows), totals: plain({ revenue: sum(rows, 'revenue'), cogs: sum(rows, 'cogs'), profit: sum(rows, 'profit') }),
        };
      }

      case 'client-profitability': {
        const rows = await tdb.$queryRaw<any[]>`
          WITH rev AS (
            SELECT client_id, sum(round((subtotal - discount_amount) * rate, 2)) AS revenue FROM documents
            WHERE doc_type = 'INVOICE' AND status IN ('APPROVED','SENT','PARTIALLY_PAID','PAID') AND doc_date BETWEEN ${from} AND ${to} GROUP BY client_id),
          mat AS (
            SELECT n.client_id, sum(round(dl.qty * dl.unit_cost, 2)) AS material FROM delivery_note_items dl
            JOIN delivery_notes n ON n.id = dl.delivery_id AND n.status = 'POSTED' WHERE n.delivery_date BETWEEN ${from} AND ${to} GROUP BY n.client_id),
          svc AS (
            SELECT v.client_id, sum(extract(epoch FROM (v.check_out_at - v.check_in_at)) / 3600) AS hours,
              sum(extract(epoch FROM (v.check_out_at - v.check_in_at)) / 3600 * coalesce(e.hourly_cost, 0)) AS service_cost
            FROM client_visits v JOIN employees e ON e.id = v.employee_id
            WHERE v.status = 'APPROVED' AND v.check_in_at::date BETWEEN ${from} AND ${to} GROUP BY v.client_id)
          SELECT c.id, c.legal_name AS client, coalesce(rev.revenue, 0) AS revenue, coalesce(mat.material, 0) AS material,
            round(coalesce(svc.hours, 0)::numeric, 2) AS hours, round(coalesce(svc.service_cost, 0)::numeric, 2) AS "serviceCost",
            coalesce(rev.revenue, 0) - coalesce(mat.material, 0) - round(coalesce(svc.service_cost, 0)::numeric, 2) AS contribution
          FROM clients c LEFT JOIN rev ON rev.client_id = c.id LEFT JOIN mat ON mat.client_id = c.id LEFT JOIN svc ON svc.client_id = c.id
          WHERE rev.revenue IS NOT NULL OR mat.material IS NOT NULL OR svc.hours IS NOT NULL
          ORDER BY contribution DESC`;
        return {
          title: ['Client profitability (estimated)', 'Rentabilité client (estimée)'],
          columns: [col('client', 'Client', 'Client'), col('revenue', 'Revenue', 'CA HT', 'money'), col('material', 'Material cost', 'Coût matériel', 'money'),
            col('hours', 'Service hours', 'Heures', 'number'), col('serviceCost', 'Est. service cost', 'Coût service estimé', 'money'),
            col('contribution', 'Est. contribution', 'Contribution estimée', 'money')],
          rows: plain(rows.map((r) => ({ ...r, _drill: { client: r.id } }))),
          totals: plain({ revenue: sum(rows, 'revenue'), contribution: sum(rows, 'contribution') }),
          note: ['Operational estimate (hours × hourly cost) — not accounting profit. See Profit & Loss for actual results.',
            'Estimation opérationnelle (heures × coût horaire) — pas le résultat comptable.'],
        };
      }

      case 'employees': {
        const tz = (await tdb.companyProfile.findFirst())?.timezone ?? 'UTC';
        const [employees, events, visits] = await Promise.all([
          tdb.employee.findMany({ where: { deletedAt: null }, select: { id: true, code: true, firstName: true, lastName: true } }),
          tdb.attendanceEvent.findMany({ where: { eventTimestamp: { gte: from, lte: new Date(to.getTime() + 86_400_000) } }, orderBy: { eventTimestamp: 'asc' } }),
          tdb.visit.findMany({ where: { checkInAt: { gte: from, lte: new Date(to.getTime() + 86_400_000) } }, select: { employeeId: true, status: true, checkInAt: true, checkOutAt: true } }),
        ]);
        const days = summarize(events, tz, new Date(), await schedules(tdb));
        const rows = employees.map((e) => {
          const d = days.filter((x) => x.employeeId === e.id);
          const v = visits.filter((x) => x.employeeId === e.id);
          const visitMinutes = v.filter((x) => x.checkOutAt).reduce((s, x) => s + (x.checkOutAt!.getTime() - x.checkInAt.getTime()) / 60_000, 0);
          return {
            employee: `${e.code} · ${e.firstName} ${e.lastName}`, daysPresent: d.length, hours: Math.round(d.reduce((s, x) => s + x.minutes, 0) / 6) / 10,
            lateDays: d.filter((x) => x.late).length, overtimeHours: Math.round(d.reduce((s, x) => s + x.overtimeMinutes, 0) / 6) / 10,
            visits: v.length, approvedVisits: v.filter((x) => x.status === 'APPROVED').length, pendingVisits: v.filter((x) => x.status === 'SUBMITTED').length,
            clientHours: Math.round(visitMinutes / 6) / 10,
          };
        });
        return {
          title: ['Employee report', 'Rapport employés'],
          columns: [col('employee', 'Employee', 'Employé'), col('daysPresent', 'Days present', 'Jours présents', 'number'), col('hours', 'Hours worked', 'Heures travaillées', 'number'),
            col('lateDays', 'Late arrivals', 'Retards', 'number'), col('overtimeHours', 'Overtime h', 'Heures sup.', 'number'), col('visits', 'Visits', 'Visites', 'number'),
            col('approvedVisits', 'Approved', 'Approuvées', 'number'), col('pendingVisits', 'Pending review', 'À valider', 'number'), col('clientHours', 'Client hours', 'Heures client', 'number')],
          rows,
          note: ['Late = first punch after 08:15; overtime = beyond 8 h/day (default schedule).', 'Retard = 1er pointage après 08h15 ; heures sup. au-delà de 8 h/jour.'],
        };
      }

      case 'suppliers': {
        if (!has(req, 'reports.financial', 'purchasing.read')) need(req, 'purchasing.read');
        const rows = await tdb.$queryRaw<any[]>`
          SELECT s.name AS supplier, count(d.id)::int AS bills, coalesce(sum(round(d.total * d.rate, 2)), 0) AS purchases,
            coalesce(sum(round(d.paid_amount * d.rate, 2)), 0) AS paid, coalesce(sum(round((d.total - d.paid_amount) * d.rate, 2)), 0) AS outstanding
          FROM suppliers s JOIN documents d ON d.supplier_id = s.id AND d.doc_type = 'PURCHASE' AND d.status IN ('POSTED','PARTIALLY_PAID','PAID')
          WHERE d.doc_date BETWEEN ${from} AND ${to} GROUP BY s.id ORDER BY purchases DESC`;
        return {
          title: ['Supplier report', 'Rapport fournisseurs'],
          columns: [col('supplier', 'Supplier', 'Fournisseur'), col('bills', 'Bills', 'Factures', 'number'), col('purchases', 'Purchases', 'Achats', 'money'),
            col('paid', 'Paid', 'Payé', 'money'), col('outstanding', 'Outstanding', 'Reste dû', 'money')],
          rows: plain(rows), totals: plain({ purchases: sum(rows, 'purchases'), outstanding: sum(rows, 'outstanding') }),
        };
      }

      case 'visits': {
        const rows = await tdb.visit.findMany({
          where: { checkInAt: { gte: from, lte: new Date(to.getTime() + 86_400_000) } },
          include: { client: { select: { legalName: true } }, employee: { select: { firstName: true, lastName: true } } }, orderBy: { checkInAt: 'desc' },
        });
        return {
          title: ['Visit report', 'Rapport des visites'],
          columns: [col('number', 'Visit', 'Visite'), col('checkInAt', 'Date', 'Date', 'date'), col('client', 'Client', 'Client'), col('employee', 'Employee', 'Employé'),
            col('minutes', 'Minutes', 'Minutes', 'number'), col('checkInStatus', 'Location', 'Localisation', 'badge'), col('status', 'Status', 'Statut', 'badge')],
          rows: plain(rows.map((v) => ({
            number: v.number, checkInAt: v.checkInAt, client: v.client.legalName, employee: `${v.employee.firstName} ${v.employee.lastName}`,
            minutes: v.checkOutAt ? Math.round((v.checkOutAt.getTime() - v.checkInAt.getTime()) / 60_000) : null,
            checkInStatus: v.checkInStatus, status: v.status, _source: { type: 'VISIT', id: v.id },
          }))),
        };
      }
    }
    throw notFound();
  }

  // ───────── Client 360° history (spec §11.1) ─────────

  @Get('clients/:id/history')
  async clientHistory(@Req() req: AppRequest, @Param('id') cid: string) {
    need(req, 'clients.read');
    const tdb = db(req);
    const clientId = id(cid);
    const client = await tdb.client.findFirst({ where: { id: clientId, deletedAt: null } });
    if (!client) throw notFound();
    const financial = has(req, 'sales.read', 'reports.financial');
    const [locations, contacts, contracts, workOrders, visits, delivered, installed] = await Promise.all([
      tdb.clientLocation.findMany({ where: { clientId, deletedAt: null } }),
      tdb.clientContact.findMany({ where: { clientId, deletedAt: null } }),
      tdb.clientContract.findMany({ where: { clientId, deletedAt: null } }),
      tdb.workOrder.findMany({ where: { clientId, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 100 }),
      tdb.visit.findMany({
        where: { clientId }, orderBy: { checkInAt: 'desc' }, take: 200, omit: { signatureData: true },
        include: { employee: { select: { firstName: true, lastName: true, hourlyCost: true } }, workOrder: { select: { number: true, title: true } } },
      }),
      tdb.$queryRaw<any[]>`
        SELECT i.id AS "itemId", i.code, i.name, sum(dl.qty) AS qty, sum(round(dl.qty * dl.unit_cost, 2)) AS cost
        FROM delivery_note_items dl JOIN delivery_notes d ON d.id = dl.delivery_id AND d.status = 'POSTED' AND d.client_id = ${clientId}::uuid
        JOIN items i ON i.id = dl.item_id GROUP BY i.id`,
      tdb.$queryRaw<any[]>`
        SELECT m.item_id AS "itemId", i.code, i.name, sum(m.qty) AS qty FROM material_consumptions m
        JOIN client_visits v ON v.id = m.visit_id AND v.status <> 'REJECTED' JOIN items i ON i.id = m.item_id
        WHERE m.client_id = ${clientId}::uuid GROUP BY m.item_id, i.code, i.name`,
    ]);
    // Delivered vs installed vs remaining with the client (spec §4.1).
    const materials = new Map<string, any>();
    for (const d of delivered) materials.set(d.itemId, { code: d.code, name: d.name, delivered: D(d.qty), installed: ZERO, cost: D(d.cost) });
    for (const m of installed) {
      const row = materials.get(m.itemId) ?? { code: m.code, name: m.name, delivered: ZERO, installed: ZERO, cost: ZERO };
      row.installed = row.installed.add(m.qty);
      materials.set(m.itemId, row);
    }
    const materialRows = [...materials.values()].map((m) => ({ ...m, remaining: m.delivered.sub(m.installed) }));
    const visitRows = visits.map((v) => {
      const hours = v.checkOutAt ? (v.checkOutAt.getTime() - v.checkInAt.getTime()) / 3_600_000 : 0;
      return { ...v, hours: Math.round(hours * 100) / 100, estCost: Math.round(hours * Number(v.employee.hourlyCost ?? 0) * 100) / 100, employee: { firstName: v.employee.firstName, lastName: v.employee.lastName } };
    });
    const totalHours = visitRows.filter((v) => v.status === 'APPROVED').reduce((s, v) => s + v.hours, 0);
    let finance: any = null;
    if (financial) {
      const [invoices, payments] = await Promise.all([
        tdb.document.findMany({ where: { clientId, docType: 'INVOICE' }, orderBy: { docDate: 'desc' } }),
        tdb.payment.findMany({ where: { clientId }, orderBy: { paymentDate: 'desc' } }),
      ]);
      const live = invoices.filter((i) => ['APPROVED', 'SENT', 'PARTIALLY_PAID', 'PAID'].includes(i.status));
      const revenue = live.reduce((s, i) => s.add(i.subtotal.sub(i.discountAmount).mul(i.rate).toDecimalPlaces(2)), ZERO);
      const outstanding = live.reduce((s, i) => s.add(i.total.sub(i.paidAmount).mul(i.rate).toDecimalPlaces(2)), ZERO);
      const materialCost = materialRows.reduce((s, m) => s.add(m.cost), ZERO);
      const serviceCost = visitRows.filter((v) => v.status === 'APPROVED').reduce((s, v) => s + v.estCost, 0);
      finance = {
        invoices: invoices.map((i) => ({ ...i, balance: i.total.sub(i.paidAmount) })), payments, revenue, outstanding, materialCost,
        estimatedServiceCost: serviceCost, estimatedContribution: revenue.sub(materialCost).sub(serviceCost),
      };
    }
    return plain({
      client, locations, contacts, contracts, workOrders, visits: visitRows, materials: materialRows,
      totals: { visits: visits.length, approvedHours: Math.round(totalHours * 100) / 100 }, finance,
    });
  }

  // ───────── Dashboard ─────────

  @Get('dashboard')
  async dashboard(@Req() req: AppRequest, @Query() query: unknown) {
    const tdb = db(req);
    const today = todayUtc();
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const ops: Record<string, unknown> = {};
    if (has(req, 'workorders.read', 'workorders.write', 'visits.manage')) {
      ops.openWorkOrders = await tdb.workOrder.count({ where: { deletedAt: null, status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] } } });
      ops.visitsToday = await tdb.visit.count({ where: { checkInAt: { gte: today } } });
      ops.visitsPendingReview = await tdb.visit.count({ where: { status: 'SUBMITTED' } });
      ops.visitsInProgress = await tdb.visit.count({ where: { status: 'IN_PROGRESS' } });
    }
    if (has(req, 'attendance.manage')) {
      const [{ n }] = await tdb.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM (
          SELECT DISTINCT ON (employee_id) employee_id, event_type FROM attendance_events
          WHERE event_timestamp >= ${today} ORDER BY employee_id, event_timestamp DESC) t
        WHERE event_type IN ('PUNCH_IN', 'BREAK_END')`;
      ops.employeesWorkingNow = n;
    }
    if (has(req, 'inventory.read')) {
      const [{ n }] = await tdb.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM items i
        LEFT JOIN (SELECT item_id, sum(qty) AS qty FROM stock_balances GROUP BY item_id) b ON b.item_id = i.id
        WHERE i.item_type = 'STOCK' AND i.deleted_at IS NULL AND i.minimum_stock IS NOT NULL AND coalesce(b.qty, 0) < i.minimum_stock`;
      ops.lowStockItems = n;
    }
    if (has(req, 'clients.read')) ops.activeClients = await tdb.client.count({ where: { deletedAt: null, status: 'ACTIVE' } });
    let fin: Record<string, unknown> | null = null;
    if (has(req, 'reports.financial')) {
      const p = parse(Params, query);
      const from = p.from ?? monthStart;
      const to = p.to ?? today;
      if (to < from || to.getTime() - from.getTime() > 366 * 86_400_000) throw bad('INVALID_RANGE', 'Choose a range of at most one year');
      const one = async (sql: Promise<{ v: Dec }[]>) => D((await sql)[0].v);
      const SOLD = ['APPROVED', 'SENT', 'PARTIALLY_PAID', 'PAID'];
      const [sales, receipts, supplierPayments, netCash, expenses] = await Promise.all([
        one(tdb.$queryRaw`SELECT coalesce(sum(round((subtotal - discount_amount) * rate, 2)), 0) AS v FROM documents
          WHERE doc_type = 'INVOICE' AND status = ANY(${SOLD}) AND doc_date BETWEEN ${from} AND ${to}`),
        one(tdb.$queryRaw`SELECT coalesce(sum(base_amount), 0) AS v FROM payments WHERE direction = 'IN' AND status = 'POSTED' AND payment_date BETWEEN ${from} AND ${to}`),
        one(tdb.$queryRaw`SELECT coalesce(sum(base_amount), 0) AS v FROM payments WHERE direction = 'OUT' AND status = 'POSTED' AND payment_date BETWEEN ${from} AND ${to}`),
        one(tdb.$queryRaw`SELECT coalesce(sum(l.debit - l.credit), 0) AS v FROM journal_entry_lines l
          JOIN journal_entries e ON e.id = l.entry_id AND e.entry_date BETWEEN ${from} AND ${to}
          JOIN chart_of_accounts a ON a.id = l.account_id AND (a.is_bank OR a.is_cash)`),
        one(tdb.$queryRaw`SELECT coalesce(sum(l.debit - l.credit), 0) AS v FROM journal_entry_lines l
          JOIN journal_entries e ON e.id = l.entry_id AND e.entry_date BETWEEN ${from} AND ${to}
          JOIN chart_of_accounts a ON a.id = l.account_id AND a.account_type = 'EXPENSE'`),
      ]);
      const daily = await tdb.$queryRaw<{ day: Date; v: Dec }[]>`
        SELECT d::date AS day, coalesce(sum(round((doc.subtotal - doc.discount_amount) * doc.rate, 2)), 0) AS v
        FROM generate_series(${from}::date, ${to}::date, interval '1 day') d
        LEFT JOIN documents doc ON doc.doc_date = d::date AND doc.doc_type = 'INVOICE' AND doc.status = ANY(${SOLD})
        GROUP BY d ORDER BY d`;
      const topClients = await tdb.$queryRaw<{ name: string; v: Dec }[]>`
        SELECT c.legal_name AS name, sum(round((d.subtotal - d.discount_amount) * d.rate, 2)) AS v FROM documents d JOIN clients c ON c.id = d.client_id
        WHERE d.doc_type = 'INVOICE' AND d.status = ANY(${SOLD}) AND d.doc_date BETWEEN ${from} AND ${to}
        GROUP BY c.id ORDER BY v DESC LIMIT 6`;
      const open = await tdb.document.findMany({ where: { status: { in: ['APPROVED', 'SENT', 'PARTIALLY_PAID', 'POSTED'] } } });
      const bal = (t: string) => open.filter((d) => d.docType === t).reduce((s, d) => s.add(d.total.sub(d.paidAmount).mul(d.rate).toDecimalPlaces(2)), ZERO);
      fin = {
        from, to, days: daily.length, daysWithSales: daily.filter((d) => D(d.v).greaterThan(0)).length,
        sales, receipts, supplierPayments, netCash, expenses, owedByClients: bal('INVOICE'), owedToSuppliers: bal('PURCHASE'),
        overdueInvoices: open.filter((d) => d.docType === 'INVOICE' && d.dueDate && d.dueDate < today).length,
        invoicesPendingApproval: await tdb.document.count({ where: { docType: 'INVOICE', status: 'PENDING_APPROVAL' } }),
        dailySales: daily.map((d) => ({ day: d.day, value: d.v })), topClients: topClients.map((c) => ({ name: c.name, value: c.v })),
      };
    }
    return plain({ operational: ops, financial: fin, baseCurrency: (await tdb.companyProfile.findFirst())?.baseCurrency });
  }
}
