import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from './auth';
import { db, has, id, need, notFound, plain } from './erp-core';
import { dayKey } from './erp-field';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';

/** HR monitoring API used by the HR mobile app: live team status, one employee's status, and a day's route. */
@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class HrController {
  private hr = (req: AppRequest) => need(req, 'attendance.manage', 'visits.manage', 'employees.read');

  private async tz(req: AppRequest) {
    const c = await db(req).companyProfile.findFirst({ select: { timezone: true } });
    return c?.timezone || 'Africa/Djibouti';
  }

  /** Last attendance state from a day's events: IN (on shift), BREAK, OUT (checked out), or null (no events). */
  private state(events: { eventType: string }[]): 'IN' | 'BREAK' | 'OUT' | null {
    const last = events.at(-1);
    if (!last) return null;
    return last.eventType === 'PUNCH_OUT' ? 'OUT' : last.eventType === 'BREAK_START' ? 'BREAK' : 'IN';
  }

  private status(state: 'IN' | 'BREAK' | 'OUT' | null, dayOff: boolean, battery: number | null, gpsOn: boolean | null): string {
    if (state === 'OUT') return 'CHECKED_OUT';
    if (state === 'BREAK') return 'ON_BREAK';
    if (state === 'IN') return battery != null && battery <= 20 ? 'LOW_BATTERY' : gpsOn === false ? 'GPS_OFF' : 'ON_SHIFT';
    return dayOff ? 'DAY_OFF' : 'NOT_CHECKED_IN';
  }

  @Get('reports/hr/team-status')
  async teamStatus(@Req() req: AppRequest) {
    this.hr(req);
    const tdb = db(req);
    const tz = await this.tz(req);
    const now = new Date();
    const today = dayKey(now, tz);
    const weekday = ((now.getUTCDay() + 6) % 7) + 1; // rough ISO weekday; day-off is informational only
    const emps = await tdb.employee.findMany({
      where: { deletedAt: null, status: 'ACTIVE' },
      select: { id: true, code: true, firstName: true, lastName: true, phone: true, weekendDays: true,
        department: { select: { name: true } }, designation: { select: { name: true } }, branch: { select: { name: true } } },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    const since = new Date(now.getTime() - 20 * 3_600_000);
    const [events, visits] = await Promise.all([
      tdb.attendanceEvent.findMany({ where: { eventTimestamp: { gte: since } }, select: { employeeId: true, eventType: true, eventTimestamp: true }, orderBy: { eventTimestamp: 'asc' } }),
      tdb.visit.findMany({ where: { checkInAt: { gte: since } }, select: { employeeId: true, checkInAt: true } }),
    ]);
    const evByEmp = new Map<string, { eventType: string; eventTimestamp: Date }[]>();
    for (const e of events) if (dayKey(e.eventTimestamp, tz) === today) (evByEmp.get(e.employeeId) ?? evByEmp.set(e.employeeId, []).get(e.employeeId)!).push(e);
    const visitsToday = new Map<string, number>();
    for (const v of visits) if (dayKey(v.checkInAt, tz) === today) visitsToday.set(v.employeeId, (visitsToday.get(v.employeeId) ?? 0) + 1);

    const rows = await Promise.all(emps.map(async (e) => {
      const p = await tdb.employeePosition.findFirst({ where: { employeeId: e.id }, orderBy: { recordedAt: 'desc' } });
      const evs = evByEmp.get(e.id) ?? [];
      const st = this.state(evs);
      const dayOff = e.weekendDays.includes(weekday);
      const checkInAt = evs.find((x) => x.eventType === 'PUNCH_IN')?.eventTimestamp ?? null;
      return {
        id: e.id, code: e.code, name: `${e.firstName} ${e.lastName}`, firstName: e.firstName, lastName: e.lastName, phone: e.phone,
        department: e.department?.name ?? null, designation: e.designation?.name ?? null, branch: e.branch?.name ?? null,
        status: this.status(st, dayOff, p?.batteryPct ?? null, p?.gpsOn ?? null),
        checkInAt, visitsToday: visitsToday.get(e.id) ?? 0,
        battery: p?.batteryPct ?? null, network: p?.network ?? null, gpsOn: p?.gpsOn ?? null,
        latitude: p?.latitude ?? null, longitude: p?.longitude ?? null, lastSeenAt: p?.recordedAt ?? null,
      };
    }));
    const on = (s: string) => ['ON_SHIFT', 'LOW_BATTERY', 'GPS_OFF', 'ON_BREAK'].includes(s);
    return plain({
      employees: rows,
      summary: {
        onShift: rows.filter((r) => on(r.status)).length,
        notCheckedIn: rows.filter((r) => r.status === 'NOT_CHECKED_IN').length,
        gpsOff: rows.filter((r) => r.status === 'GPS_OFF').length,
        visitsToday: [...visitsToday.values()].reduce((a, b) => a + b, 0),
      },
    });
  }

  @Get('employees/:id/live-status')
  async liveStatus(@Req() req: AppRequest, @Param('id') eid: string) {
    this.hr(req);
    const tdb = db(req);
    const tz = await this.tz(req);
    const emp = await tdb.employee.findFirst({
      where: { id: id(eid), deletedAt: null },
      select: { id: true, code: true, firstName: true, lastName: true, phone: true, weekendDays: true, workStart: true, workEnd: true,
        department: { select: { name: true } }, designation: { select: { name: true } }, branch: { select: { name: true } } },
    });
    if (!emp) throw notFound();
    const now = new Date();
    const today = dayKey(now, tz);
    const [evsAll, p, visitsToday] = await Promise.all([
      tdb.attendanceEvent.findMany({ where: { employeeId: emp.id, eventTimestamp: { gte: new Date(now.getTime() - 20 * 3_600_000) } }, select: { eventType: true, eventTimestamp: true }, orderBy: { eventTimestamp: 'asc' } }),
      tdb.employeePosition.findFirst({ where: { employeeId: emp.id }, orderBy: { recordedAt: 'desc' } }),
      tdb.visit.count({ where: { employeeId: emp.id, checkInAt: { gte: new Date(now.getTime() - 20 * 3_600_000) } } }),
    ]);
    const evs = evsAll.filter((e) => dayKey(e.eventTimestamp, tz) === today);
    const st = this.state(evs);
    return plain({
      id: emp.id, code: emp.code, name: `${emp.firstName} ${emp.lastName}`, phone: emp.phone,
      department: emp.department?.name ?? null, designation: emp.designation?.name ?? null, branch: emp.branch?.name ?? null,
      status: this.status(st, emp.weekendDays.includes(((now.getUTCDay() + 6) % 7) + 1), p?.batteryPct ?? null, p?.gpsOn ?? null),
      checkInAt: evs.find((e) => e.eventType === 'PUNCH_IN')?.eventTimestamp ?? null,
      checkOutAt: [...evs].reverse().find((e) => e.eventType === 'PUNCH_OUT')?.eventTimestamp ?? null,
      shift: { start: emp.workStart, end: emp.workEnd },
      battery: p?.batteryPct ?? null, network: p?.network ?? null, gpsOn: p?.gpsOn ?? null,
      latitude: p?.latitude ?? null, longitude: p?.longitude ?? null, lastSeenAt: p?.recordedAt ?? null,
      visitsToday,
    });
  }

  @Get('checkin/route/:id')
  async route(@Req() req: AppRequest, @Param('id') eid: string, @Query('for_date') forDate?: string) {
    this.hr(req);
    const tdb = db(req);
    const tz = await this.tz(req);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(forDate ?? '') ? forDate! : dayKey(new Date(), tz);
    const from = new Date(`${day}T00:00:00.000Z`);
    const to = new Date(`${day}T23:59:59.999Z`);
    const [pings, visits] = await Promise.all([
      tdb.employeePosition.findMany({ where: { employeeId: id(eid), recordedAt: { gte: from, lte: to } }, orderBy: { recordedAt: 'asc' }, take: 5000,
        select: { latitude: true, longitude: true, accuracy: true, recordedAt: true, batteryPct: true, gpsOn: true } }),
      tdb.visit.findMany({ where: { employeeId: id(eid), checkInAt: { gte: from, lte: to } }, orderBy: { checkInAt: 'asc' },
        include: { client: { select: { legalName: true } }, location: { select: { label: true } } } }),
    ]);
    const R = 6371000, toR = Math.PI / 180;
    let km = 0;
    for (let i = 1; i < pings.length; i++) {
      const a = pings[i - 1], b = pings[i];
      const dLat = (Number(b.latitude) - Number(a.latitude)) * toR, dLng = (Number(b.longitude) - Number(a.longitude)) * toR;
      const s = Math.sin(dLat / 2) ** 2 + Math.cos(Number(a.latitude) * toR) * Math.cos(Number(b.latitude) * toR) * Math.sin(dLng / 2) ** 2;
      km += 2 * R * Math.asin(Math.sqrt(s)) / 1000;
    }
    return plain({
      date: day,
      shift: { start: pings[0]?.recordedAt ?? null, end: pings.at(-1)?.recordedAt ?? null },
      km: Math.round(km * 10) / 10,
      pings,
      visits: visits.map((v) => ({ id: v.id, number: v.number, client: v.client.legalName, site: v.location?.label ?? null,
        checkInAt: v.checkInAt, checkOutAt: v.checkOutAt, latitude: v.checkInLat, longitude: v.checkInLng, status: v.status })),
    });
  }
}
