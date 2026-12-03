import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { allowedNext, classifyLocation, PunchType, workedMinutes } from './accounting';
import { AuthGuard } from './auth';
import { audit, bad, conflict, db, has, id, myEmployee, need, nextNumber, notFound, plain, TDb, Tx, uid } from './erp-core';
import { clientIp } from './platform-db';
import { attendanceOverview, iso } from './planning';
import { postDelivery } from './erp-stock';
import { Prisma } from '../generated/tenant';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const Fix = {
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  accuracy: z.number().min(0).max(100_000).nullable().optional(),
  deviceTimestamp: z.coerce.date(),
  captureMode: z.enum(['LIVE', 'SYNCED']).default('LIVE'),
};
const Range = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), employeeId: z.string().uuid().optional() }).passthrough();
const MAX_CLOCK_SKEW_MS = 15 * 60_000;

/** Work-day defaults, used when an employee's schedule is not loaded. */
export const WORKDAY = { startMinutes: 8 * 60, graceMinutes: 15, standardMinutes: 8 * 60 };

export interface Schedule { startMinutes: number; standardMinutes: number; weekendDays: number[] }
const hm = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
/** An employee's own schedule; a shift ending before it starts runs past midnight. */
export function scheduleOf(e: { workStart: string; workEnd: string; breakMinutes: number; weekendDays: number[] }): Schedule {
  const start = hm(e.workStart);
  let len = hm(e.workEnd) - start;
  if (len <= 0) len += 24 * 60;
  return { startMinutes: start, standardMinutes: Math.max(0, len - e.breakMinutes), weekendDays: e.weekendDays };
}

export function dayKey(d: Date, tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export function localMinutes(d: Date, tz: string) {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d).split(':').map(Number);
  return (h % 24) * 60 + m;
}

/** Per-employee, per-day attendance summary from immutable punch events. */
export function summarize(events: { employeeId: string; eventType: string; eventTimestamp: Date }[], tz: string, now = new Date(), schedules?: Map<string, Schedule>) {
  const days = new Map<string, { employeeId: string; day: string; events: { eventType: string; at: Date }[] }>();
  for (const e of events) {
    const k = `${e.employeeId}|${dayKey(e.eventTimestamp, tz)}`;
    if (!days.has(k)) days.set(k, { employeeId: e.employeeId, day: dayKey(e.eventTimestamp, tz), events: [] });
    days.get(k)!.events.push({ eventType: e.eventType, at: e.eventTimestamp });
  }
  return [...days.values()].map((d) => {
    const minutes = workedMinutes(d.events, dayKey(now, tz) === d.day ? now : undefined);
    const firstIn = d.events.find((e) => e.eventType === 'PUNCH_IN');
    const s = schedules?.get(d.employeeId) ?? WORKDAY;
    const late = !!firstIn && localMinutes(firstIn.at, tz) > s.startMinutes + WORKDAY.graceMinutes;
    return { employeeId: d.employeeId, day: d.day, minutes, late, firstIn: firstIn?.at ?? null, overtimeMinutes: Math.max(0, minutes - s.standardMinutes) };
  });
}

async function lastFix(tdb: TDb, employeeId: string) {
  const e = await tdb.attendanceEvent.findFirst({
    where: { employeeId, latitude: { not: null } }, orderBy: { serverTimestamp: 'desc' },
    select: { latitude: true, longitude: true, serverTimestamp: true },
  });
  return e ? { lat: Number(e.latitude), lng: Number(e.longitude), at: e.serverTimestamp } : null;
}

/**
 * Keeps one open REMINDER task per work order for its assigned technicians: created on first assignment,
 * re-targeted on reassignment, cancelled when everyone is unassigned.
 */
export async function syncWorkOrderReminder(tx: Tx, req: AppRequest, wo: { id: string; number: string; title: string; description: string | null; priority: string; clientId: string; scheduledDate: Date | null }, employeeIds: string[]) {
  const open = await tx.task.findFirst({ where: { workOrderId: wo.id, kind: 'REMINDER', deletedAt: null, status: { in: ['OPEN', 'IN_PROGRESS'] } } });
  if (!employeeIds.length) {
    if (open) await tx.task.update({ where: { id: open.id }, data: { status: 'CANCELLED', updatedBy: uid(req) } });
    return;
  }
  // shortcut: 08:00 at UTC+3 (Djibouti) on the scheduled day; use the tenant timezone if other zones are onboarded.
  const dueAt = wo.scheduledDate ? new Date(wo.scheduledDate.getTime() + 5 * 3_600_000) : new Date();
  const data = { title: `${wo.number} — ${wo.title}`, description: wo.description, priority: wo.priority, clientId: wo.clientId, assigneeIds: [...new Set(employeeIds)], dueAt, updatedBy: uid(req) };
  if (open) await tx.task.update({ where: { id: open.id }, data });
  else await tx.task.create({ data: { ...data, kind: 'REMINDER', workOrderId: wo.id, createdBy: uid(req) } });
}

const visitInclude = {
  client: { select: { id: true, legalName: true } },
  employee: { select: { id: true, code: true, firstName: true, lastName: true } },
  location: { select: { id: true, label: true, latitude: true, longitude: true, radiusMeters: true } },
  workOrder: { select: { id: true, number: true, title: true } },
} as const;

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class FieldController {
  // ───────── Attendance ─────────

  @Post('attendance/punch')
  async punch(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'attendance.self', 'attendance.manage');
    const input = parse(z.object({
      eventType: z.enum(['PUNCH_IN', 'PUNCH_OUT', 'BREAK_START', 'BREAK_END']), ...Fix,
      deviceId: z.string().max(100).optional(), notes: z.string().max(500).optional(),
    }).strict(), body);
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    const last = await tdb.attendanceEvent.findFirst({ where: { employeeId: emp.id }, orderBy: { eventTimestamp: 'desc' } });
    const tz = (await tdb.companyProfile.findFirst())?.timezone ?? 'UTC';
    // A new day always starts with PUNCH_IN; forgotten punch-outs need an HR correction, not a silent fix.
    const lastToday = last && dayKey(last.eventTimestamp, tz) === dayKey(input.deviceTimestamp, tz) ? (last.eventType as PunchType) : null;
    const allowed = allowedNext(lastToday);
    if (!allowed.includes(input.eventType)) throw conflict('INVALID_SEQUENCE', `Expected one of: ${allowed.join(', ')}`);
    const now = new Date();
    let { status } = classifyLocation({ lat: input.lat, lng: input.lng, accuracy: input.accuracy }, null, await lastFix(tdb, emp.id), now);
    if (input.captureMode === 'LIVE' && Math.abs(now.getTime() - input.deviceTimestamp.getTime()) > MAX_CLOCK_SKEW_MS) status = 'SUSPICIOUS';
    const ev = await tdb.attendanceEvent.create({
      data: {
        employeeId: emp.id, eventType: input.eventType, eventTimestamp: input.deviceTimestamp, latitude: input.lat ?? null,
        longitude: input.lng ?? null, gpsAccuracy: input.accuracy ?? null, deviceId: input.deviceId, ipAddress: clientIp(req),
        validationStatus: status, captureMode: input.captureMode, notes: input.notes,
      },
    });
    return plain(ev);
  }

  @Get('attendance/me')
  async myAttendance(@Req() req: AppRequest, @Query() q: unknown) {
    need(req, 'attendance.self', 'attendance.manage');
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    const { from, to } = parse(Range, q);
    const events = await tdb.attendanceEvent.findMany({
      where: { employeeId: emp.id, eventTimestamp: { gte: from ?? new Date(Date.now() - 31 * 86_400_000), lte: to ?? new Date() } },
      orderBy: { eventTimestamp: 'asc' },
    });
    const tz = (await tdb.companyProfile.findFirst())?.timezone ?? 'UTC';
    const last = events.at(-1);
    return plain({
      // summarize needs ascending events, so compute days before reversing for display.
      days: summarize(events, tz, new Date(), new Map([[emp.id, scheduleOf(emp)]])).reverse(), employee: { id: emp.id, name: `${emp.firstName} ${emp.lastName}` }, events: [...events].reverse(),
      next: allowedNext(last && dayKey(last.eventTimestamp, tz) === dayKey(new Date(), tz) ? (last.eventType as PunchType) : null),
    });
  }

  @Get('attendance')
  async attendance(@Req() req: AppRequest, @Query() q: unknown) {
    need(req, 'attendance.manage');
    const { from, to, employeeId } = parse(Range, q);
    const tdb = db(req);
    const events = await tdb.attendanceEvent.findMany({
      where: { ...(employeeId && { employeeId }), eventTimestamp: { gte: from ?? new Date(Date.now() - 7 * 86_400_000), lte: to ?? new Date() } },
      include: { employee: { select: { code: true, firstName: true, lastName: true } } },
      orderBy: { eventTimestamp: 'desc' }, take: 2000,
    });
    const tz = (await tdb.companyProfile.findFirst())?.timezone ?? 'UTC';
    const names = new Map(events.map((e) => [e.employeeId, `${e.employee.code} · ${e.employee.firstName} ${e.employee.lastName}`]));
    const days = summarize([...events].reverse(), tz, new Date(), await schedules(tdb)).map((d) => ({ ...d, employee: names.get(d.employeeId) }));
    return plain({ events, days: days.reverse() });
  }

  /** One employee's day-by-day field log: check-in/out, breaks and client visits (in/out) on one timeline. */
  @Get('field/activity-log')
  async activityLog(@Req() req: AppRequest, @Query() q: unknown) {
    need(req, 'attendance.manage', 'visits.manage');
    const { employeeId, from, to } = parse(z.object({
      employeeId: z.string().uuid(),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).strict(), q);
    if (to < from) throw bad('BAD_RANGE', '"to" must not be before "from"');
    const tdb = db(req);
    const emp = await tdb.employee.findUnique({ where: { id: employeeId }, include: { designation: { select: { name: true } } } });
    if (!emp) throw notFound();
    const tz = (await tdb.companyProfile.findFirst())?.timezone ?? 'UTC';
    // Query a day wider on each side (UTC), then group by LOCAL day so events near local midnight land on the right date.
    const lo = new Date(`${from}T00:00:00.000Z`); lo.setUTCDate(lo.getUTCDate() - 1);
    const hi = new Date(`${to}T00:00:00.000Z`); hi.setUTCDate(hi.getUTCDate() + 2);
    const [events, visits] = await Promise.all([
      tdb.attendanceEvent.findMany({ where: { employeeId, eventTimestamp: { gte: lo, lt: hi } }, orderBy: { eventTimestamp: 'asc' } }),
      tdb.visit.findMany({
        where: { employeeId, checkInAt: { gte: lo, lt: hi } },
        include: { client: { select: { legalName: true } }, location: { select: { label: true } } },
        orderBy: { checkInAt: 'asc' },
      }),
    ]);
    // Log Type mirrors the user's spec: the opening event of a pair is IN, the closing event is OUT.
    const PUNCH: Record<string, { label: string; logType: 'IN' | 'OUT' }> = {
      PUNCH_IN: { label: 'Check-in', logType: 'IN' }, PUNCH_OUT: { label: 'Check-out', logType: 'OUT' },
      BREAK_START: { label: 'Break start', logType: 'IN' }, BREAK_END: { label: 'Break stop', logType: 'OUT' },
    };
    const num = (d: Prisma.Decimal | null) => (d == null ? null : Number(d));
    interface Entry { kind: 'ATTENDANCE' | 'VISIT'; label: string; at: Date; logType: 'IN' | 'OUT'; location: string | null; lat: number | null; lng: number | null; status: string | null }
    const entries: Entry[] = [];
    for (const e of events) {
      const m = PUNCH[e.eventType];
      if (m) entries.push({ kind: 'ATTENDANCE', label: m.label, at: e.eventTimestamp, logType: m.logType, location: null, lat: num(e.latitude), lng: num(e.longitude), status: e.validationStatus });
    }
    for (const v of visits) {
      const place = v.location?.label ?? v.client?.legalName ?? null;
      entries.push({ kind: 'VISIT', label: 'Visit', at: v.checkInAt, logType: 'IN', location: place, lat: num(v.checkInLat), lng: num(v.checkInLng), status: v.checkInStatus });
      if (v.checkOutAt) entries.push({ kind: 'VISIT', label: 'Visit', at: v.checkOutAt, logType: 'OUT', location: place, lat: num(v.checkOutLat), lng: num(v.checkOutLng), status: v.checkOutStatus ?? null });
    }
    const byDay = new Map<string, Entry[]>();
    for (const e of entries) {
      const k = dayKey(e.at, tz);
      if (k < from || k > to) continue; // trim the widened window back to the requested local range
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k)!.push(e);
    }
    const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, es]) => ({
      date,
      entries: es.sort((a, b) => a.at.getTime() - b.at.getTime())
        .map((e) => ({ kind: e.kind, label: e.label, time: e.at.toISOString(), logType: e.logType, location: e.location, lat: e.lat, lng: e.lng, status: e.status })),
    }));
    return { employee: { id: emp.id, code: emp.code, name: `${emp.firstName} ${emp.lastName}`, position: emp.designation?.name ?? null }, from, to, tz, days };
  }

  // ───────── Location trail (mobile app sends positions continuously, on or off the clock) ─────────

  @Post('my/positions')
  @HttpCode(200)
  async savePositions(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'attendance.self', 'attendance.manage');
    const { positions } = parse(z.object({
      positions: z.array(z.object({
        lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
        accuracy: z.number().min(0).max(100_000).nullable().optional(), recordedAt: z.coerce.date(),
        battery: z.number().int().min(0).max(100).nullable().optional(), network: z.string().max(10).nullable().optional(), gpsOn: z.boolean().nullable().optional(),
      })).min(1).max(200), // one batch; the client flushes its offline queue in chunks
    }).strict(), body);
    const emp = await myEmployee(db(req), req);
    const cutoff = Date.now() + 5 * 60_000; // drop fixes with an implausible future device clock
    const { count } = await db(req).employeePosition.createMany({
      data: positions.filter((p) => p.recordedAt.getTime() <= cutoff)
        .map((p) => ({ employeeId: emp.id, latitude: p.lat, longitude: p.lng, accuracy: p.accuracy ?? null, recordedAt: p.recordedAt, batteryPct: p.battery ?? null, network: p.network ?? null, gpsOn: p.gpsOn ?? null })),
    });
    return { saved: count };
  }

  @Get('positions')
  async positions(@Req() req: AppRequest, @Query() q: unknown) {
    need(req, 'attendance.manage');
    const { from, to, employeeId } = parse(Range, q);
    const tdb = db(req);
    if (employeeId) { // one employee's trail over the range
      const rows = await tdb.employeePosition.findMany({
        where: { employeeId, recordedAt: { gte: from ?? new Date(Date.now() - 86_400_000), lte: to ?? new Date() } },
        orderBy: { recordedAt: 'asc' }, take: 5000,
      });
      return plain(rows);
    }
    // Otherwise every active employee with their latest position + device telemetry + current attendance status
    // (for the Live Map side panel). Employees with no fix yet are returned too, with null coordinates.
    const emps = await tdb.employee.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, select: { id: true, code: true, firstName: true, lastName: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] });
    const since = new Date(Date.now() - 20 * 3_600_000); // today-ish, to read the current shift status
    const latest = await Promise.all(emps.map(async (e) => {
      const [p, ev] = await Promise.all([
        tdb.employeePosition.findFirst({ where: { employeeId: e.id }, orderBy: { recordedAt: 'desc' } }),
        tdb.attendanceEvent.findFirst({ where: { employeeId: e.id, eventTimestamp: { gte: since } }, orderBy: { eventTimestamp: 'desc' }, select: { eventType: true } }),
      ]);
      const attendance = !ev ? 'OFF' : ev.eventType === 'PUNCH_OUT' ? 'OUT' : ev.eventType.startsWith('BREAK') && ev.eventType !== 'BREAK_END' ? 'BREAK' : 'IN';
      return { employee: e, latitude: p?.latitude ?? null, longitude: p?.longitude ?? null, accuracy: p?.accuracy ?? null, recordedAt: p?.recordedAt ?? null,
        battery: p?.batteryPct ?? null, network: p?.network ?? null, gpsOn: p?.gpsOn ?? null, attendance };
    }));
    return plain(latest);
  }

  // ───────── Technician helpers ─────────

  @Get('my/locations')
  async myLocations(@Req() req: AppRequest) {
    need(req, 'visits.self', 'visits.manage');
    const rows = await db(req).clientLocation.findMany({
      where: { isActive: true, deletedAt: null, client: { deletedAt: null, status: 'ACTIVE' } },
      select: { id: true, label: true, address: true, latitude: true, longitude: true, radiusMeters: true, client: { select: { id: true, legalName: true } } },
      orderBy: { label: 'asc' },
    });
    return plain(rows);
  }

  @Get('my/work-orders')
  async myWorkOrders(@Req() req: AppRequest) {
    need(req, 'visits.self', 'visits.manage');
    const emp = await myEmployee(db(req), req);
    return plain(await db(req).workOrder.findMany({
      where: { deletedAt: null, status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] }, assignments: { some: { employeeId: emp.id } } },
      include: { client: { select: { id: true, legalName: true } }, location: { select: { id: true, label: true } } },
      orderBy: { scheduledDate: 'asc' },
    }));
  }

  @Get('work-orders/:id/assignees')
  async assignees(@Req() req: AppRequest, @Param('id') wid: string) {
    need(req, 'workorders.read', 'workorders.write', 'visits.manage');
    return plain(await db(req).workOrderAssignment.findMany({
      where: { workOrderId: id(wid) }, include: { employee: { select: { id: true, code: true, firstName: true, lastName: true } } },
    }));
  }

  @Put('work-orders/:id/assignees')
  async assign(@Req() req: AppRequest, @Param('id') wid: string, @Body() body: unknown) {
    need(req, 'workorders.write');
    const { employeeIds } = parse(z.object({ employeeIds: z.array(z.string().uuid()).max(50) }).strict(), body);
    const workOrderId = id(wid);
    return db(req).$transaction(async (tx) => {
      const wo = await tx.workOrder.findFirst({ where: { id: workOrderId, deletedAt: null } });
      if (!wo) throw notFound();
      await tx.workOrderAssignment.deleteMany({ where: { workOrderId } });
      await tx.workOrderAssignment.createMany({ data: employeeIds.map((employeeId) => ({ workOrderId, employeeId })) });
      if (wo.status === 'OPEN' && employeeIds.length) await tx.workOrder.update({ where: { id: workOrderId }, data: { status: 'ASSIGNED' } });
      await syncWorkOrderReminder(tx, req, wo, employeeIds);
      await audit(tx, req, 'WORK_ORDER_ASSIGN', 'work_order', workOrderId, undefined, { employeeIds });
      return { workOrderId, employeeIds };
    });
  }

  /** Everything needed to print a signed work-order completion sheet: the order, its client/site, assigned technicians, and each visit's work + materials. */
  @Get('work-orders/:id/completion')
  async completion(@Req() req: AppRequest, @Param('id') wid: string) {
    need(req, 'workorders.read', 'workorders.write', 'visits.manage');
    const wo = await db(req).workOrder.findFirst({
      where: { id: id(wid), deletedAt: null },
      include: {
        client: { select: { legalName: true, contactPerson: true, phone: true, email: true, address: true, city: true, country: true } },
        location: { select: { label: true, address: true } },
        assignments: { include: { employee: { select: { code: true, firstName: true, lastName: true } } } },
        visits: {
          where: { status: { not: 'REJECTED' } },
          orderBy: { checkInAt: 'asc' },
          include: {
            employee: { select: { firstName: true, lastName: true } },
            materials: { include: { item: { select: { code: true, name: true, unit: true } } } },
          },
        },
      },
    });
    if (!wo) throw notFound();
    const company = await db(req).companyProfile.findFirst(); // includes logos + the alternate print identity
    return plain({ ...wo, company });
  }

  // ───────── Client visits ─────────

  @Post('visits/check-in')
  async checkIn(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'visits.self', 'visits.manage');
    const input = parse(z.object({
      clientLocationId: z.string().uuid(), workOrderId: z.string().uuid().optional(), ...Fix, explanation: z.string().trim().max(1000).optional(),
    }).strict(), body);
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    if (await tdb.visit.findFirst({ where: { employeeId: emp.id, status: 'IN_PROGRESS' } })) {
      throw conflict('VISIT_OPEN', 'Check out of your current visit first');
    }
    const loc = await tdb.clientLocation.findFirst({ where: { id: input.clientLocationId, isActive: true, deletedAt: null } });
    if (!loc) throw bad('INVALID_LOCATION', 'Unknown client location');
    if (input.workOrderId) {
      const wo = await tdb.workOrder.findFirst({
        where: { id: input.workOrderId, clientId: loc.clientId, deletedAt: null, ...(!has(req, 'visits.manage') && { assignments: { some: { employeeId: emp.id } } }) },
      });
      if (!wo) throw bad('INVALID_WORK_ORDER', 'Work order not found for this client or not assigned to you');
    }
    const now = new Date();
    let { status, distance } = classifyLocation(
      { lat: input.lat, lng: input.lng, accuracy: input.accuracy },
      { lat: Number(loc.latitude), lng: Number(loc.longitude), radius: loc.radiusMeters }, await lastFix(tdb, emp.id), now,
    );
    if (input.captureMode === 'LIVE' && Math.abs(now.getTime() - input.deviceTimestamp.getTime()) > MAX_CLOCK_SKEW_MS) status = 'SUSPICIOUS';
    if (status !== 'WITHIN_GEOFENCE' && !input.explanation) {
      throw bad('EXPLANATION_REQUIRED', `Location check: ${status}${distance != null ? ` (${Math.round(distance)} m from site)` : ''}. Please add an explanation.`);
    }
    return tdb.$transaction(async (tx) => {
      const visit = await tx.visit.create({
        data: {
          number: await nextNumber(tx, 'VIS'), workOrderId: input.workOrderId, clientId: loc.clientId, clientLocationId: loc.id, employeeId: emp.id,
          checkInDeviceAt: input.deviceTimestamp, checkInLat: input.lat ?? null, checkInLng: input.lng ?? null, checkInAccuracy: input.accuracy ?? null,
          checkInDistance: distance != null ? Math.round(distance * 100) / 100 : null, checkInStatus: status, captureMode: input.captureMode,
          explanation: input.explanation, createdBy: uid(req),
        },
      });
      if (input.workOrderId) await tx.workOrder.updateMany({ where: { id: input.workOrderId, status: { in: ['OPEN', 'ASSIGNED'] } }, data: { status: 'IN_PROGRESS' } });
      return plain(visit);
    });
  }

  /** Check out. Work and materials are optional here — they can be filled in later; the visit becomes a DRAFT until submitted. */
  @Post('visits/:id/check-out')
  @HttpCode(200)
  async checkOut(@Req() req: AppRequest, @Param('id') vid: string, @Body() body: unknown) {
    need(req, 'visits.self', 'visits.manage');
    const input = parse(z.object({
      ...Fix,
      workDescription: z.string().trim().max(5000).optional(),
      materials: z.array(z.object({ itemId: z.string().uuid(), qty: z.number().positive().max(1_000_000) })).max(100).default([]),
      signatureData: z.string().max(400_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, 'Signature must be a PNG data URL').optional(),
      signedBy: z.string().trim().max(200).optional(),
      late: z.boolean().default(false), // checking out after the fact (missed it live)
      explanation: z.string().trim().max(1000).optional(),
    }).strict(), body);
    if (input.late && !input.explanation) throw bad('EXPLANATION_REQUIRED', 'Explain why the check-out is recorded later');
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    const visit = await tdb.visit.findFirst({ where: { id: id(vid), employeeId: emp.id }, include: { location: true } });
    if (!visit) throw notFound();
    if (visit.status !== 'IN_PROGRESS') throw conflict('VISIT_CLOSED', 'This visit is already checked out');
    const target = visit.location ? { lat: Number(visit.location.latitude), lng: Number(visit.location.longitude), radius: visit.location.radiusMeters } : null;
    const { status } = classifyLocation({ lat: input.lat, lng: input.lng, accuracy: input.accuracy }, target, null, new Date());
    return tdb.$transaction(async (tx) => {
      if (input.materials.length) {
        const items = await tx.item.count({ where: { id: { in: input.materials.map((m) => m.itemId) }, deletedAt: null } });
        if (items !== new Set(input.materials.map((m) => m.itemId)).size) throw bad('INVALID_ITEM', 'Unknown item in materials');
        await tx.visitMaterial.createMany({ data: input.materials.map((m) => ({ visitId: visit.id, clientId: visit.clientId, itemId: m.itemId, qty: m.qty })) });
      }
      const row = await tx.visit.update({
        where: { id: visit.id },
        data: {
          checkOutAt: new Date(), checkOutDeviceAt: input.deviceTimestamp, checkOutLat: input.lat ?? null, checkOutLng: input.lng ?? null,
          checkOutStatus: input.late ? 'MANUAL' : status, workDescription: input.workDescription, signatureData: input.signatureData, signedBy: input.signedBy,
          status: 'DRAFT', // editable until submitted
          ...(input.explanation && { explanation: [visit.explanation, input.explanation].filter(Boolean).join(' · ') }),
          ...((input.captureMode === 'SYNCED' || input.late) && { captureMode: input.late ? 'MANUAL' : 'SYNCED' }),
        },
      });
      return plain(row);
    });
  }

  /** Update a not-yet-submitted visit's work performed and materials delivered (replaces the materials list). */
  @Post('visits/:id/update')
  @HttpCode(200)
  async updateVisit(@Req() req: AppRequest, @Param('id') vid: string, @Body() body: unknown) {
    need(req, 'visits.self', 'visits.manage');
    const input = parse(z.object({
      workDescription: z.string().trim().max(5000).optional(),
      materials: z.array(z.object({ itemId: z.string().uuid(), qty: z.number().positive().max(1_000_000) })).max(100).optional(),
      signatureData: z.string().max(400_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, 'Signature must be a PNG data URL').optional(),
      signedBy: z.string().trim().max(200).optional(),
    }).strict(), body);
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    const v = await tdb.visit.findFirst({ where: { id: id(vid), employeeId: emp.id } });
    if (!v) throw notFound();
    if (!['IN_PROGRESS', 'DRAFT'].includes(v.status)) throw conflict('VISIT_LOCKED', 'This visit is already submitted and can no longer be edited');
    return tdb.$transaction(async (tx) => {
      if (input.materials) {
        await tx.visitMaterial.deleteMany({ where: { visitId: v.id } });
        if (input.materials.length) {
          const items = await tx.item.count({ where: { id: { in: input.materials.map((m) => m.itemId) }, deletedAt: null } });
          if (items !== new Set(input.materials.map((m) => m.itemId)).size) throw bad('INVALID_ITEM', 'Unknown item in materials');
          await tx.visitMaterial.createMany({ data: input.materials.map((m) => ({ visitId: v.id, clientId: v.clientId, itemId: m.itemId, qty: m.qty })) });
        }
      }
      const row = await tx.visit.update({
        where: { id: v.id },
        data: { ...(input.workDescription !== undefined && { workDescription: input.workDescription }), ...(input.signatureData && { signatureData: input.signatureData }), ...(input.signedBy !== undefined && { signedBy: input.signedBy }) },
      });
      return plain(row);
    });
  }

  /** Finalize a visit (employee done editing): DRAFT/IN_PROGRESS → SUBMITTED, ready for manager review. */
  @Post('visits/:id/submit')
  @HttpCode(200)
  async submitVisit(@Req() req: AppRequest, @Param('id') vid: string) {
    need(req, 'visits.self', 'visits.manage');
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    const v = await tdb.visit.findFirst({ where: { id: id(vid), employeeId: emp.id } });
    if (!v) throw notFound();
    if (!['IN_PROGRESS', 'DRAFT'].includes(v.status)) throw conflict('ALREADY_SUBMITTED', 'This visit is already submitted');
    if (!v.checkOutAt) throw bad('NOT_CHECKED_OUT', 'Check out of the visit before submitting');
    if (!v.workDescription || v.workDescription.trim().length < 3) throw bad('WORK_REQUIRED', 'Describe the work performed before submitting');
    return plain(await tdb.visit.update({ where: { id: v.id }, data: { status: 'SUBMITTED' } }));
  }

  /** Record a visit that was missed live (no check-in/out at the time): manual times, required explanation, stamped MANUAL. */
  @Post('visits/manual')
  @HttpCode(200)
  async manualVisit(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'visits.self', 'visits.manage');
    const input = parse(z.object({
      clientLocationId: z.string().uuid(), workOrderId: z.string().uuid().optional(),
      checkInAt: z.coerce.date(), checkOutAt: z.coerce.date().optional(),
      workDescription: z.string().trim().max(5000).optional(),
      materials: z.array(z.object({ itemId: z.string().uuid(), qty: z.number().positive().max(1_000_000) })).max(100).default([]),
      explanation: z.string().trim().min(3).max(1000),
      signatureData: z.string().max(400_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, 'Signature must be a PNG data URL').optional(),
      signedBy: z.string().trim().max(200).optional(),
    }).strict(), body);
    const now = new Date();
    if (input.checkInAt > new Date(now.getTime() + MAX_CLOCK_SKEW_MS)) throw bad('INVALID_DATES', 'The check-in cannot be in the future');
    if (input.checkOutAt && input.checkOutAt < input.checkInAt) throw bad('INVALID_DATES', 'The check-out is before the check-in');
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    const loc = await tdb.clientLocation.findFirst({ where: { id: input.clientLocationId, isActive: true, deletedAt: null } });
    if (!loc) throw bad('INVALID_LOCATION', 'Unknown client location');
    if (input.workOrderId) {
      const wo = await tdb.workOrder.findFirst({ where: { id: input.workOrderId, clientId: loc.clientId, deletedAt: null, ...(!has(req, 'visits.manage') && { assignments: { some: { employeeId: emp.id } } }) } });
      if (!wo) throw bad('INVALID_WORK_ORDER', 'Work order not found for this client or not assigned to you');
    }
    return tdb.$transaction(async (tx) => {
      const visit = await tx.visit.create({
        data: {
          number: await nextNumber(tx, 'VIS'), workOrderId: input.workOrderId, clientId: loc.clientId, clientLocationId: loc.id, employeeId: emp.id,
          checkInAt: input.checkInAt, checkInDeviceAt: input.checkInAt, checkInStatus: 'MANUAL', captureMode: 'MANUAL',
          checkOutAt: input.checkOutAt ?? null, checkOutDeviceAt: input.checkOutAt ?? null, checkOutStatus: input.checkOutAt ? 'MANUAL' : null,
          workDescription: input.workDescription, explanation: input.explanation, signatureData: input.signatureData, signedBy: input.signedBy,
          status: 'DRAFT', createdBy: uid(req),
        },
      });
      if (input.materials.length) {
        const items = await tx.item.count({ where: { id: { in: input.materials.map((m) => m.itemId) }, deletedAt: null } });
        if (items !== new Set(input.materials.map((m) => m.itemId)).size) throw bad('INVALID_ITEM', 'Unknown item in materials');
        await tx.visitMaterial.createMany({ data: input.materials.map((m) => ({ visitId: visit.id, clientId: visit.clientId, itemId: m.itemId, qty: m.qty })) });
      }
      if (input.workOrderId) await tx.workOrder.updateMany({ where: { id: input.workOrderId, status: { in: ['OPEN', 'ASSIGNED'] } }, data: { status: 'IN_PROGRESS' } });
      return plain(visit);
    });
  }

  /** For visits approved before materials were issued automatically (or when the warehouse needs choosing). */
  @Post('visits/:id/issue-materials')
  @HttpCode(200)
  async issueMaterials(@Req() req: AppRequest, @Param('id') vid: string, @Body() body: unknown) {
    need(req, 'visits.manage');
    const { warehouseId } = parse(z.object({ warehouseId: z.string().uuid().optional() }).strict(), body ?? {});
    return db(req).$transaction(async (tx) => {
      const v = await tx.visit.findUnique({ where: { id: id(vid) } });
      if (!v) throw notFound();
      if (v.status !== 'APPROVED') throw conflict('NOT_APPROVED', 'Materials are issued once the visit is approved');
      const d = await issueVisitMaterials(tx, uid(req), v.id, warehouseId);
      if (d) await audit(tx, req, 'VISIT_MATERIALS_ISSUED', 'client_visit', v.id, undefined, { delivery: d.number });
      return plain({ delivery: d });
    });
  }

  /** Manager reopens a submitted visit for edits: SUBMITTED → DRAFT (back to the employee). Approved visits stay final. */
  @Post('visits/:id/unlock')
  @HttpCode(200)
  async unlockVisit(@Req() req: AppRequest, @Param('id') vid: string) {
    need(req, 'visits.manage');
    const tdb = db(req);
    const v = await tdb.visit.findUnique({ where: { id: id(vid) } });
    if (!v) throw notFound();
    if (v.status !== 'SUBMITTED') throw conflict('NOT_SUBMITTED', 'Only a submitted (not yet approved) visit can be unlocked');
    const row = await tdb.visit.update({ where: { id: v.id }, data: { status: 'DRAFT' } });
    await audit(tdb, req, 'VISIT_UNLOCK', 'client_visit', v.id, { status: 'SUBMITTED' }, { status: 'DRAFT' });
    return plain(row);
  }

  @Post('visits/:id/:decision')
  @HttpCode(200)
  async review(@Req() req: AppRequest, @Param('id') vid: string, @Param('decision') decision: string, @Body() body: unknown) {
    need(req, 'visits.manage');
    if (!['approve', 'reject'].includes(decision)) throw notFound();
    const { note, completeWorkOrder, warehouseId } = parse(z.object({ note: z.string().trim().max(1000).optional(), completeWorkOrder: z.boolean().default(false), warehouseId: z.string().uuid().optional() }).strict(), body ?? {});
    return db(req).$transaction(async (tx) => {
      const v = await tx.visit.findUnique({ where: { id: id(vid) } });
      if (!v) throw notFound();
      if (v.status !== 'SUBMITTED') throw conflict('NOT_SUBMITTED', 'Only submitted visits can be reviewed; approved records are final');
      const row = await tx.visit.update({
        where: { id: v.id },
        data: { status: decision === 'approve' ? 'APPROVED' : 'REJECTED', reviewedBy: uid(req), reviewedAt: new Date(), reviewNote: note },
      });
      if (decision === 'approve' && completeWorkOrder && v.workOrderId) {
        await tx.workOrder.update({ where: { id: v.workOrderId }, data: { status: 'COMPLETED' } });
        await tx.task.updateMany({ where: { workOrderId: v.workOrderId, status: { in: ['OPEN', 'IN_PROGRESS'] } }, data: { status: 'DONE', completedAt: new Date(), completedBy: uid(req) } });
      }
      const delivery = decision === 'approve' ? await issueVisitMaterials(tx, uid(req), v.id, warehouseId) : null;
      await audit(tx, req, `VISIT_${row.status}`, 'client_visit', v.id, { status: v.status }, { status: row.status, note, delivery: delivery?.number });
      return plain(row);
    });
  }

  @Get('visits')
  async visits(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'visits.self', 'visits.manage');
    const where: any = {};
    // Managers see everyone's visits; `mine=1` (the mobile app) restricts to the caller's own, so they only act on theirs.
    if (!has(req, 'visits.manage') || q.mine === '1') where.employeeId = (await myEmployee(db(req), req)).id;
    else if (q.employeeId) where.employeeId = id(q.employeeId);
    if (q.clientId) where.clientId = id(q.clientId);
    if (q.status) where.status = String(q.status);
    const rows = await db(req).visit.findMany({ where, include: visitInclude, orderBy: { checkInAt: 'desc' }, take: 200, omit: { signatureData: true } });
    return plain(rows);
  }

  @Get('visits/:id')
  async visit(@Req() req: AppRequest, @Param('id') vid: string) {
    need(req, 'visits.self', 'visits.manage');
    const v = await db(req).visit.findUnique({
      where: { id: id(vid) },
      include: { ...visitInclude, materials: { include: { item: { select: { code: true, name: true, unit: true } } } } },
    });
    if (!v) throw notFound();
    if (!has(req, 'visits.manage') && v.employeeId !== (await myEmployee(db(req), req)).id) throw notFound();
    const delivery = await db(req).delivery.findUnique({ where: { visitId: v.id }, select: { id: true, number: true, status: true } });
    return plain({ ...v, delivery });
  }

  // ───────── Working hours & attendance overview ─────────

  @Put('employees/:id/schedule')
  async setSchedule(@Req() req: AppRequest, @Param('id') eid: string, @Body() body: unknown) {
    need(req, 'employees.write');
    const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
    const input = parse(z.object({
      workStart: hhmm, workEnd: hhmm, breakMinutes: z.number().int().min(0).max(600),
      weekendDays: z.array(z.number().int().min(1).max(7)).max(6),
    }).strict(), body);
    const tdb = db(req);
    const before = await tdb.employee.findFirst({ where: { id: id(eid), deletedAt: null }, select: { id: true, workStart: true, workEnd: true, breakMinutes: true, weekendDays: true } });
    if (!before) throw notFound();
    const data = { ...input, weekendDays: [...new Set(input.weekendDays)].sort() };
    if (scheduleOf(data).standardMinutes <= 0) throw bad('INVALID_SCHEDULE', 'The break is longer than the working day');
    const row = await tdb.employee.update({ where: { id: before.id }, data: { ...data, updatedBy: uid(req) }, select: { id: true, workStart: true, workEnd: true, breakMinutes: true, weekendDays: true } });
    await audit(tdb, req, 'EMPLOYEE_SCHEDULE', 'employee', row.id, before, row);
    return row;
  }

  /** Dashboard: who is in / not punched today, and per-employee present / absent / hours for the range. */
  @Get('attendance/overview')
  async overview(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'attendance.manage');
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const tdb = db(req);
    const tz = (await tdb.companyProfile.findFirst())?.timezone ?? 'UTC';
    const now = new Date();
    const today = dayKey(now, tz);
    const from = day.test(q.from ?? '') ? q.from : `${today.slice(0, 8)}01`;
    const to = day.test(q.to ?? '') ? q.to : today;
    if (from > to) throw bad('INVALID_RANGE', 'The start is after the end');
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > 400) throw bad('INVALID_RANGE', 'Choose a range of at most 400 days');
    const lo = new Date(Date.parse(from) - 86_400_000);
    const hi = new Date(Math.max(Date.parse(to), Date.parse(today)) + 2 * 86_400_000);
    const [employees, events, leaves, holidays] = await Promise.all([
      tdb.employee.findMany({
        where: { deletedAt: null, status: 'ACTIVE' }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        select: { id: true, code: true, firstName: true, lastName: true, workStart: true, workEnd: true, breakMinutes: true, weekendDays: true, employmentType: true, branch: { select: { name: true } } },
      }),
      tdb.attendanceEvent.findMany({ where: { eventTimestamp: { gte: lo, lte: hi } }, orderBy: { eventTimestamp: 'asc' } }),
      tdb.leaveRequest.findMany({ where: { status: 'APPROVED', startDate: { lte: new Date(Math.max(Date.parse(to), Date.parse(today))) }, endDate: { gte: new Date(Math.min(Date.parse(from), Date.parse(today))) } }, select: { employeeId: true, startDate: true, endDate: true } }),
      tdb.publicHoliday.findMany({ where: { deletedAt: null, holidayDate: { gte: lo, lte: hi } }, select: { holidayDate: true } }),
    ]);
    const sched = new Map(employees.map((e) => [e.id, scheduleOf(e)]));
    const days = summarize(events, tz, now, sched);
    // Freelancers: presence comes from client visits (tasks) rather than punches.
    const free = employees.filter((e) => e.employmentType === 'FREELANCER').map((e) => e.id);
    if (free.length) {
      const visits = await tdb.visit.findMany({ where: { employeeId: { in: free }, checkInAt: { gte: lo, lte: hi } }, select: { employeeId: true, checkInAt: true, checkOutAt: true }, orderBy: { checkInAt: 'asc' } });
      const byDay = new Map<string, { employeeId: string; day: string; minutes: number; late: boolean; firstIn: Date | null; overtimeMinutes: number }>();
      for (const v of visits) {
        const k = `${v.employeeId}|${dayKey(v.checkInAt, tz)}`;
        const d = byDay.get(k) ?? { employeeId: v.employeeId, day: dayKey(v.checkInAt, tz), minutes: 0, late: false, firstIn: v.checkInAt, overtimeMinutes: 0 };
        d.minutes += Math.round(((v.checkOutAt ?? now).getTime() - v.checkInAt.getTime()) / 60_000);
        byDay.set(k, d);
      }
      const punched = new Set(days.map((d) => `${d.employeeId}|${d.day}`));
      days.push(...[...byDay.entries()].filter(([k]) => !punched.has(k)).map(([, d]) => d));
    }
    const lastToday = new Map<string, string>(); // employee → last punch type today (events are ascending)
    for (const e of events) if (dayKey(e.eventTimestamp, tz) === today) lastToday.set(e.employeeId, e.eventType);
    const r = attendanceOverview({
      employees: employees.map((e) => ({ id: e.id, schedule: sched.get(e.id)!, onTaskOnly: e.employmentType === 'FREELANCER' })), days, from, to, today, nowMinutes: localMinutes(now, tz),
      leaves: leaves.map((l) => ({ employeeId: l.employeeId, start: iso(l.startDate), end: iso(l.endDate) })), holidays: holidays.map((h) => iso(h.holidayDate)),
      punchedOut: new Set([...lastToday].filter(([, t]) => t === 'PUNCH_OUT').map(([k]) => k)),
    });
    const info = new Map(employees.map((e) => [e.id, { code: e.code, name: `${e.firstName} ${e.lastName}`, branch: e.branch?.name ?? null, workStart: e.workStart, workEnd: e.workEnd, employmentType: e.employmentType }]));
    return plain({ from, to, today, tz, totals: r.totals, todayList: r.todayList.map((x) => ({ ...x, ...info.get(x.employeeId) })), rows: r.rows.map((x) => ({ ...x, ...info.get(x.employeeId) })) });
  }

  // ───────── Out-of-office trips (buying materials, prospecting, site surveys…) ─────────

  private canReviewTrips = (req: AppRequest) => has(req, 'visits.manage', 'attendance.manage');

  /** Starts a live trip (GPS now), or records a finished one afterwards (manual times, flagged MANUAL). */
  @Post('trips')
  async startTrip(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'attendance.self', 'visits.self', 'attendance.manage', 'visits.manage');
    const input = parse(TripStart, body);
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    const manual = !!input.startAt;
    const now = new Date();
    if (manual) {
      if (!input.endAt || !input.outcome) throw bad('END_REQUIRED', 'A trip recorded afterwards needs its end time and outcome');
      if (input.endAt < input.startAt!) throw bad('INVALID_DATES', 'The end is before the start');
      if (input.endAt > new Date(now.getTime() + MAX_CLOCK_SKEW_MS)) throw bad('INVALID_DATES', 'The trip cannot end in the future');
    } else if (await tdb.fieldTrip.findFirst({ where: { employeeId: emp.id, status: 'IN_PROGRESS' } })) {
      throw conflict('TRIP_OPEN', 'End your current trip first');
    }
    return tdb.$transaction(async (tx) => plain(await tx.fieldTrip.create({
      data: {
        number: await nextNumber(tx, 'TRIP'), employeeId: emp.id, purpose: input.purpose, destination: input.destination,
        contactName: input.contactName ?? null, contactPhone: input.contactPhone ?? null, plan: input.plan ?? null,
        startAt: manual ? input.startAt! : now, startDeviceAt: input.deviceTimestamp ?? null,
        startLat: input.lat ?? null, startLng: input.lng ?? null, startAccuracy: input.accuracy ?? null,
        ...(manual && { endAt: input.endAt, outcome: input.outcome, amountSpent: input.amountSpent ?? null, status: 'SUBMITTED', captureMode: 'MANUAL' }),
        createdBy: uid(req),
      },
    })));
  }

  @Post('trips/:id/end')
  @HttpCode(200)
  async endTrip(@Req() req: AppRequest, @Param('id') tid: string, @Body() body: unknown) {
    need(req, 'attendance.self', 'visits.self', 'attendance.manage', 'visits.manage');
    const input = parse(z.object({ ...Fix, outcome: z.string().trim().min(3).max(5000), amountSpent: amount.optional() }).strict(), body);
    const tdb = db(req);
    const emp = await myEmployee(tdb, req);
    const t = await tdb.fieldTrip.findFirst({ where: { id: id(tid), employeeId: emp.id } });
    if (!t) throw notFound();
    if (t.status !== 'IN_PROGRESS') throw conflict('TRIP_CLOSED', 'This trip is already closed');
    return plain(await tdb.fieldTrip.update({
      where: { id: t.id },
      data: {
        endAt: new Date(), endDeviceAt: input.deviceTimestamp, endLat: input.lat ?? null, endLng: input.lng ?? null, endAccuracy: input.accuracy ?? null,
        outcome: input.outcome, amountSpent: input.amountSpent ?? null, status: 'SUBMITTED',
      },
    }));
  }

  @Get('trips')
  async trips(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'attendance.self', 'visits.self', 'visits.manage', 'attendance.manage');
    const where: any = {};
    if (!this.canReviewTrips(req) || q.mine === '1') where.employeeId = (await myEmployee(db(req), req)).id;
    else if (q.employeeId) where.employeeId = id(q.employeeId);
    if (q.status) where.status = String(q.status).slice(0, 20);
    if (q.purpose) where.purpose = String(q.purpose).slice(0, 20);
    if (q.from || q.to) where.startAt = { ...(q.from && { gte: new Date(q.from) }), ...(q.to && { lt: new Date(new Date(q.to).getTime() + 86_400_000) }) };
    const rows = await db(req).fieldTrip.findMany({ where, include: { employee: { select: { id: true, code: true, firstName: true, lastName: true } } }, orderBy: { startAt: 'desc' }, take: 300 });
    return plain(rows);
  }

  @Post('trips/:id/:decision')
  @HttpCode(200)
  async reviewTrip(@Req() req: AppRequest, @Param('id') tid: string, @Param('decision') decision: string, @Body() body: unknown) {
    if (!this.canReviewTrips(req)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Permission denied' });
    if (!['approve', 'reject'].includes(decision)) throw notFound();
    const { note } = parse(z.object({ note: z.string().trim().max(1000).optional() }).strict(), body ?? {});
    return db(req).$transaction(async (tx) => {
      const t = await tx.fieldTrip.findUnique({ where: { id: id(tid) } });
      if (!t) throw notFound();
      if (t.status !== 'SUBMITTED') throw conflict('NOT_SUBMITTED', 'Only submitted trips can be reviewed');
      const row = await tx.fieldTrip.update({ where: { id: t.id }, data: { status: decision === 'approve' ? 'APPROVED' : 'REJECTED', reviewedBy: uid(req), reviewedAt: new Date(), reviewNote: note } });
      await audit(tx, req, `TRIP_${row.status}`, 'field_trip', t.id, { status: t.status }, { status: row.status, number: t.number, note });
      return plain(row);
    });
  }
}

const amount = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d{1,14}(\.\d{1,4})?$/.test(v), 'Invalid amount');
const TripStart = z.object({
  purpose: z.enum(['PURCHASE', 'PROSPECTING', 'SITE_SURVEY', 'DELIVERY', 'ADMIN', 'OTHER']),
  destination: z.string().trim().min(2).max(300),
  contactName: z.string().trim().max(200).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  plan: z.string().trim().max(5000).optional(),
  lat: Fix.lat, lng: Fix.lng, accuracy: Fix.accuracy,
  deviceTimestamp: z.coerce.date().optional(),
  // Recording afterwards:
  startAt: z.coerce.date().optional(), endAt: z.coerce.date().optional(),
  outcome: z.string().trim().min(3).max(5000).optional(), amountSpent: amount.optional(),
}).strict();

/** Every employee's schedule, keyed by employee id. */
export async function schedules(tdb: TDb) {
  const rows = await tdb.employee.findMany({ select: { id: true, workStart: true, workEnd: true, breakMinutes: true, weekendDays: true } });
  return new Map(rows.map((e) => [e.id, scheduleOf(e)]));
}

/**
 * Materials used on an approved visit leave stock: what the client did not already hold from earlier deliveries
 * (delivered − installed on other visits) is issued through a delivery note linked to the visit. Idempotent.
 */
export async function issueVisitMaterials(tx: Tx, userId: string, visitId: string, warehouseId?: string) {
  if (await tx.delivery.findUnique({ where: { visitId } })) return null;
  const v = await tx.visit.findUniqueOrThrow({ where: { id: visitId } });
  const mats = await tx.visitMaterial.findMany({ where: { visitId }, include: { item: { select: { itemType: true } } } });
  const used = new Map<string, Prisma.Decimal>();
  for (const m of mats) if (m.item.itemType === 'STOCK') used.set(m.itemId, (used.get(m.itemId) ?? new Prisma.Decimal(0)).add(m.qty));
  const lines: { itemId: string; qty: string }[] = [];
  for (const [itemId, qty] of used) {
    const [delivered, installedElsewhere] = await Promise.all([
      tx.deliveryLine.aggregate({ _sum: { qty: true }, where: { itemId, delivery: { clientId: v.clientId, status: 'POSTED' } } }),
      tx.visitMaterial.aggregate({ _sum: { qty: true }, where: { itemId, clientId: v.clientId, visitId: { not: visitId }, visit: { status: { not: 'REJECTED' } } } }),
    ]);
    const atClient = (delivered._sum.qty ?? new Prisma.Decimal(0)).sub(installedElsewhere._sum.qty ?? 0);
    const need = qty.sub(Prisma.Decimal.max(atClient, 0));
    if (need.greaterThan(0)) lines.push({ itemId, qty: need.toString() });
  }
  if (!lines.length) return null;
  const wh = warehouseId
    ? await tx.warehouse.findFirst({ where: { id: warehouseId, deletedAt: null, isActive: true } })
    : await tx.warehouse.findFirst({ where: { deletedAt: null, isActive: true }, orderBy: { createdAt: 'asc' } });
  if (!wh) throw bad('INVALID_WAREHOUSE', 'Choose the warehouse the materials came from');
  const day = v.checkOutAt ?? new Date();
  return postDelivery(tx, userId, {
    clientId: v.clientId, warehouseId: wh.id, deliveryDate: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate())),
    visitId, notes: `Materials used on visit ${v.number}`, lines,
  });
}
