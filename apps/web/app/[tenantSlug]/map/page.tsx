'use client';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, ErrorText, useApi } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

/** OpenStreetMap view of client sites (geofence circles) and today's visit check-ins. */
export default function MapPage() {
  const { base, can } = useTenant();
  const { tr } = useI18n();
  const locations = useApi<any[]>(`${base}/my/locations`);
  const visits = useApi<any[]>(can('visits.manage') ? `${base}/visits` : null);
  const positions = useApi<any[]>(can('attendance.manage') ? `${base}/positions` : null);
  // shortcut: shows up to 200 employee residences (the list cap); paginate if a tenant ever exceeds that.
  const employees = useApi<{ items: any[] }>(can('visits.manage') || can('employees.read') ? `${base}/r/employees?limit=200` : null);
  const ref = useRef<HTMLDivElement>(null);

  // Live: refresh everyone's last known position every 30s.
  useEffect(() => {
    if (!can('attendance.manage')) return;
    const id = setInterval(() => positions.reload(), 30_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!ref.current || !locations.data) return;
    let map: any;
    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !ref.current) return;
      map = L.map(ref.current).setView([11.588, 43.145], 12);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
      const pts: [number, number][] = [];
      for (const l of locations.data!) {
        const p: [number, number] = [Number(l.latitude), Number(l.longitude)];
        pts.push(p);
        L.circle(p, { radius: l.radiusMeters, color: '#1d4ed8', weight: 1, fillOpacity: 0.1 }).addTo(map);
        L.circleMarker(p, { radius: 6, color: '#1d4ed8', fillOpacity: 0.9 }).bindPopup(`<b>${escapeHtml(l.client.legalName)}</b><br>${escapeHtml(l.label)}`).addTo(map);
      }
      const today = new Date().toISOString().slice(0, 10);
      for (const v of visits.data ?? []) {
        if (v.checkInLat == null || String(v.checkInAt).slice(0, 10) !== today) continue;
        const p: [number, number] = [Number(v.checkInLat), Number(v.checkInLng)];
        pts.push(p);
        const color = v.checkInStatus === 'WITHIN_GEOFENCE' ? '#15803d' : '#b91c1c';
        L.circleMarker(p, { radius: 5, color, fillOpacity: 0.9 })
          .bindPopup(`${escapeHtml(v.employee.firstName)} ${escapeHtml(v.employee.lastName)}<br>${escapeHtml(v.client.legalName)}<br>${v.checkInStatus}`).addTo(map);
      }
      for (const e of employees.data?.items ?? []) {
        if (e.latitude == null || e.longitude == null) continue;
        const p: [number, number] = [Number(e.latitude), Number(e.longitude)];
        pts.push(p);
        L.circleMarker(p, { radius: 7, color: '#ea580c', fillColor: '#f97316', fillOpacity: 0.9, weight: 2 })
          .bindPopup(`🏠 <b>${escapeHtml(e.firstName)} ${escapeHtml(e.lastName)}</b><br>${tr('Residence', 'Domicile')}${e.homeAddress ? `<br>${escapeHtml(e.homeAddress)}` : ''}`).addTo(map);
      }
      for (const p of positions.data ?? []) {
        if (p.latitude == null || p.longitude == null) continue; // no fix yet — shown in the side panel only
        const pt: [number, number] = [Number(p.latitude), Number(p.longitude)];
        pts.push(pt);
        const ini = escapeHtml(((p.employee.firstName?.[0] ?? '') + (p.employee.lastName?.[0] ?? '')).toUpperCase() || '?');
        const icon = L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15],
          html: `<div style="background:#7c3aed;color:#fff;border-radius:50%;width:30px;height:30px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)">${ini}</div>` });
        L.marker(pt, { icon })
          .bindPopup(`<b>${escapeHtml(p.employee.firstName)} ${escapeHtml(p.employee.lastName)}</b><br>${tr('Last seen', 'Vu à')}: ${escapeHtml(new Date(p.recordedAt).toLocaleString())}`).addTo(map);
      }
      if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 16 });
    });
    return () => { cancelled = true; map?.remove(); };
  }, [locations.data, visits.data, positions.data, employees.data]);

  const people = positions.data ?? [];
  const active = people.filter((p: any) => p.attendance === 'IN').length;
  const stDot = (s: string) => (s === 'IN' ? '#16a34a' : s === 'BREAK' ? '#f59e0b' : s === 'OUT' ? '#64748b' : '#cbd5e1');
  const stLabel = (s: string) => (s === 'IN' ? tr('On shift', 'En service') : s === 'BREAK' ? tr('On break', 'En pause') : s === 'OUT' ? tr('Checked out', 'Sorti') : tr('Not checked in', 'Non pointé'));

  return (
    <>
      <h1>{tr('Live map', 'Carte en direct')}</h1>
      <ErrorText error={locations.error || visits.error || positions.error || employees.error} />
      <div className="live-map-wrap">
        <Card>
          <div ref={ref} className="map" />
          <p className="muted">{tr('Blue: client sites. Green / red: today’s check-ins inside / outside the geofence. Purple: live positions (initials). Orange: residences.', 'Bleu : sites clients. Vert / rouge : arrivées du jour dans / hors du périmètre. Violet : positions en direct (initiales). Orange : domiciles.')}</p>
        </Card>
        {positions.data && (
          <Card>
            <div className="row spread"><strong>{tr('Field employees', 'Employés terrain')}</strong><span className="muted">{active} {tr('on shift', 'en service')} · {people.length}</span></div>
            <div className="team-list">
              {people.map((p: any) => {
                const ini = ((p.employee.firstName?.[0] ?? '') + (p.employee.lastName?.[0] ?? '')).toUpperCase() || '?';
                return (
                  <div className="team-row" key={p.employee.id}>
                    <span className="team-avatar" style={{ background: stDot(p.attendance) }}>{ini}</span>
                    <div className="grow">
                      <div>{p.employee.firstName} {p.employee.lastName}</div>
                      <div className="muted small">
                        {p.battery != null ? <span style={{ color: p.battery <= 20 ? '#b91c1c' : undefined }}>🔋 {p.battery}%</span> : '🔋 —'}
                        {' · '}{p.network && p.network !== 'OFF' ? p.network : tr('offline', 'hors ligne')}
                        {p.gpsOn === false && ` · ⚠ ${tr('GPS off', 'GPS coupé')}`}
                        {p.recordedAt && ` · ${new Date(p.recordedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                      </div>
                    </div>
                    <span className="team-status"><span className="dot" style={{ background: stDot(p.attendance) }} /> {stLabel(p.attendance)}</span>
                  </div>
                );
              })}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}

function escapeHtml(s: string) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
