import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { D, ZERO } from './accounting';
import { AuthGuard } from './auth';
import {
  audit, bad, baseCurrency, conflict, db, id, need, nextNumber, notFound, plain, postJournal, reverseJournal, stockIn, stockOut,
  systemAccount, todayUtc, uid, type Tx,
} from './erp-core';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const qty = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d{1,12}(\.\d{1,3})?$/.test(v) && Number(v) > 0, 'Invalid quantity');
const signedQty = z.union([z.string(), z.number()]).transform(String).refine((v) => /^-?\d{1,12}(\.\d{1,3})?$/.test(v) && Number(v) !== 0, 'Invalid quantity');
const money = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d{1,14}(\.\d{1,4})?$/.test(v), 'Invalid amount');

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class StockController {
  @Get('stock/balances')
  async balances(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'inventory.read');
    const rows = await db(req).stockBalance.findMany({
      where: { ...(q.warehouseId && { warehouseId: id(q.warehouseId) }), ...(q.itemId && { itemId: id(q.itemId) }) },
      include: { item: { select: { code: true, name: true, unit: true, minimumStock: true } }, warehouse: { select: { code: true, name: true } } },
      orderBy: [{ item: { code: 'asc' } }],
    });
    return plain(rows.map((b) => ({
      ...b, avgCost: b.qty.isZero() ? '0' : b.value.div(b.qty).toDecimalPlaces(4).toString(),
      belowMinimum: b.item.minimumStock != null && b.qty.lessThan(b.item.minimumStock),
    })));
  }

  @Get('stock/entries')
  async entries(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'inventory.read');
    return plain(await db(req).stockEntry.findMany({
      where: { ...(q.itemId && { itemId: id(q.itemId) }), ...(q.warehouseId && { warehouseId: id(q.warehouseId) }) },
      include: { item: { select: { code: true, name: true } }, warehouse: { select: { code: true } } },
      orderBy: { createdAt: 'desc' }, take: 500,
    }));
  }

  @Post('stock/adjustments')
  async adjust(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'inventory.write');
    const input = parse(z.object({
      itemId: z.string().uuid(), warehouseId: z.string().uuid(), qty: signedQty, unitCost: money.optional(),
      reason: z.string().trim().min(3).max(500), date: z.coerce.date().optional(),
    }).strict(), body);
    const q = D(input.qty);
    if (q.greaterThan(0) && input.unitCost == null) throw bad('UNIT_COST_REQUIRED', 'Unit cost is required when adding stock');
    return db(req).$transaction(async (tx) => {
      const item = await tx.item.findFirst({ where: { id: input.itemId, deletedAt: null, itemType: 'STOCK' } });
      if (!item) throw bad('INVALID_ITEM', 'Adjustments apply to stock items only');
      const date = input.date ?? todayUtc();
      const sourceId = randomUUID();
      const move = { itemId: item.id, warehouseId: input.warehouseId, date, movementType: 'ADJUSTMENT', sourceType: 'ADJUSTMENT', sourceId, userId: uid(req) };
      const value = q.greaterThan(0) ? await stockIn(tx, { ...move, qty: q, unitCost: D(input.unitCost!) }) : (await stockOut(tx, { ...move, qty: q.abs() })).value;
      const [inv, adj, base] = [await systemAccount(tx, 'INVENTORY'), await systemAccount(tx, 'STOCK_ADJ'), await baseCurrency(tx)];
      const common = { currencyCode: base, fxAmount: value, rate: D(1) };
      if (!value.isZero()) {
        await postJournal(tx, {
          date, memo: `Stock adjustment ${item.code}: ${input.reason}`, sourceType: 'ADJUSTMENT', sourceId, userId: uid(req),
          lines: q.greaterThan(0)
            ? [{ accountId: inv, debit: value, ...common }, { accountId: adj, credit: value, ...common }]
            : [{ accountId: adj, debit: value, ...common }, { accountId: inv, credit: value, ...common }],
        });
      }
      await audit(tx, req, 'STOCK_ADJUST', 'item', item.id, undefined, { ...input, value: value.toString() });
      return { sourceId, value: value.toString() };
    });
  }

  @Post('stock/transfers')
  async transfer(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'inventory.write');
    const input = parse(z.object({
      itemId: z.string().uuid(), fromWarehouseId: z.string().uuid(), toWarehouseId: z.string().uuid(), qty, date: z.coerce.date().optional(),
    }).strict(), body);
    if (input.fromWarehouseId === input.toWarehouseId) throw bad('SAME_WAREHOUSE', 'Choose two different warehouses');
    return db(req).$transaction(async (tx) => {
      const date = input.date ?? todayUtc();
      const sourceId = randomUUID();
      const base = { itemId: input.itemId, qty: D(input.qty), date, movementType: 'TRANSFER', sourceType: 'TRANSFER', sourceId, userId: uid(req) };
      const out = await stockOut(tx, { ...base, warehouseId: input.fromWarehouseId });
      await stockIn(tx, { ...base, warehouseId: input.toWarehouseId, unitCost: out.unitCost });
      await audit(tx, req, 'STOCK_TRANSFER', 'item', input.itemId, undefined, input);
      return { sourceId };
    });
  }

  // ───────── Deliveries (stock leaves; COGS recognised) ─────────

  @Post('deliveries')
  async deliver(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'inventory.write');
    const input = parse(z.object({
      clientId: z.string().uuid(), warehouseId: z.string().uuid(), deliveryDate: z.coerce.date(), invoiceId: z.string().uuid().optional(),
      notes: z.string().max(1000).optional(), lines: z.array(z.object({ itemId: z.string().uuid(), qty })).min(1).max(100),
    }).strict(), body);
    return db(req).$transaction(async (tx) => {
      if (input.invoiceId && !(await tx.document.findFirst({ where: { id: input.invoiceId, docType: 'INVOICE', clientId: input.clientId } }))) {
        throw bad('INVALID_INVOICE', 'Invoice does not belong to this client');
      }
      const row = await postDelivery(tx, uid(req), input);
      await audit(tx, req, 'DELIVERY_POST', 'delivery', row.id, undefined, input);
      return plain(row);
    });
  }

  @Get('deliveries')
  async deliveries(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'inventory.read', 'sales.read');
    return plain(await db(req).delivery.findMany({
      where: { ...(q.clientId && { clientId: id(q.clientId) }) },
      include: { client: { select: { legalName: true } }, warehouse: { select: { code: true } }, invoice: { select: { number: true } }, _count: { select: { lines: true } } },
      orderBy: { createdAt: 'desc' }, take: 300,
    }));
  }

  @Get('deliveries/:id')
  async delivery(@Req() req: AppRequest, @Param('id') did: string) {
    need(req, 'inventory.read', 'sales.read');
    const d = await db(req).delivery.findUnique({
      where: { id: id(did) },
      include: { client: true, warehouse: true, invoice: { select: { id: true, number: true } }, lines: { include: { item: { select: { code: true, name: true, unit: true } } } } },
    });
    if (!d) throw notFound();
    return plain(d);
  }

  @Post('deliveries/:id/cancel')
  @HttpCode(200)
  async cancelDelivery(@Req() req: AppRequest, @Param('id') did: string) {
    need(req, 'inventory.write');
    return db(req).$transaction(async (tx) => {
      const d = await tx.delivery.findUnique({ where: { id: id(did) }, include: { lines: true } });
      if (!d) throw notFound();
      if (d.status !== 'POSTED') throw conflict('ALREADY_CANCELLED', 'Delivery is already cancelled');
      const date = todayUtc();
      for (const l of d.lines) {
        await stockIn(tx, {
          itemId: l.itemId, warehouseId: d.warehouseId, qty: l.qty, unitCost: l.unitCost, date, movementType: 'DELIVERY_RETURN',
          sourceType: 'DELIVERY_CANCEL', sourceId: d.id, userId: uid(req), clientId: d.clientId,
        });
      }
      if (d.journalEntryId) await reverseJournal(tx, d.journalEntryId, date, uid(req), `Cancel delivery ${d.number}`);
      const row = await tx.delivery.update({ where: { id: d.id }, data: { status: 'CANCELLED' } });
      await audit(tx, req, 'DELIVERY_CANCEL', 'delivery', d.id);
      return plain(row);
    });
  }
}

/** Posts a delivery note: stock leaves the warehouse at average cost and cost of goods sold is booked. */
export async function postDelivery(tx: Tx, userId: string, input: {
  clientId: string; warehouseId: string; deliveryDate: Date; invoiceId?: string; visitId?: string; notes?: string; lines: { itemId: string; qty: string }[];
}) {
  const delivery = await tx.delivery.create({
    data: {
      number: await nextNumber(tx, 'DN'), clientId: input.clientId, warehouseId: input.warehouseId, deliveryDate: input.deliveryDate,
      invoiceId: input.invoiceId, visitId: input.visitId, notes: input.notes, createdBy: userId,
    },
  });
  let total = ZERO;
  for (const l of input.lines) {
    const item = await tx.item.findFirst({ where: { id: l.itemId, deletedAt: null } });
    if (!item || item.itemType !== 'STOCK') throw bad('INVALID_ITEM', 'Deliveries contain stock items only');
    const { value, unitCost } = await stockOut(tx, {
      itemId: item.id, warehouseId: input.warehouseId, qty: D(l.qty), date: input.deliveryDate, movementType: 'DELIVERY',
      sourceType: 'DELIVERY', sourceId: delivery.id, userId, clientId: input.clientId,
    });
    await tx.deliveryLine.create({ data: { deliveryId: delivery.id, itemId: item.id, qty: l.qty, unitCost } });
    total = total.add(value);
  }
  let journalEntryId: string | null = null;
  if (!total.isZero()) {
    const base = await baseCurrency(tx);
    const common = { currencyCode: base, fxAmount: total, rate: D(1), clientId: input.clientId };
    const je = await postJournal(tx, {
      date: input.deliveryDate, memo: `Delivery ${delivery.number} (cost of goods sold)`, sourceType: 'DELIVERY', sourceId: delivery.id, userId,
      lines: [{ accountId: await systemAccount(tx, 'COGS'), debit: total, ...common }, { accountId: await systemAccount(tx, 'INVENTORY'), credit: total, ...common }],
    });
    journalEntryId = je.id;
  }
  return tx.delivery.update({ where: { id: delivery.id }, data: { journalEntryId } });
}
