'use client';
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTenant } from '@/components/TenantShell';
import { Card, CsvButton, ErrorText, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

interface Pos { latitude: string; longitude: string; recordedAt: string; accuracy?: string | null }
const hav = (a: [number, number], b: [number, number]) => {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b[0] - a[0]) * toR, dLng = (b[1] - a[1]) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};
const hhmm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

export default function RouteReplayPage() {
  const { base, can } = useTenant();
  const { tr, locale } = useI18n();
  const today = new Date().toISOString().slice(0, 10);
  const [employeeId, setEmployeeId] = useState('');
  const [day, setDay] = useState(today);
  const [trail, setTrail] = useState<Pos[] | null>(null);
  const [visits, setVisits] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  // Employee list from whoever has location data (manager view).
  const latest = useApi<any[]>(can('attendance.manage') ? `${base}/positions` : null);
  const people = useMemo(() => (latest.data ?? []).map((p) => ({ id: p.employee.id, label: `${p.employee.firstName} ${p.employee.lastName}` })), [latest.data]);

  // Playback
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const [t, setT] = useState(0); // virtual ms since shift start
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);

  const pts = useMemo<[number, number][]>(() => (trail ?? []).map((p) => [Number(p.latitude), Number(p.longitude)]), [trail]);
  const times = useMemo(() => (trail ?? []).map((p) => new Date(p.recordedAt).getTime()), [trail]);
  const start = times[0] ?? 0;
  const duration = times.length ? times[times.length - 1] - start : 0;
  const distance = useMemo(() => pts.reduce((s, p, i) => (i ? s + hav(pts[i - 1], p) : 0), 0), [pts]);

  async function load() {
    if (!employeeId) return;
    setLoading(true); setErr(''); setTrail(null); setVisits([]); setPlaying(false); setT(0);
    try {
      const from = `${day}T00:00:00.000Z`, to = `${day}T23:59:59.999Z`;
      const trailP = can('attendance.manage') ? api<Pos[]>(`${base}/positions?employeeId=${employeeId}&from=${from}&to=${to}`) : Promise.resolve([]);
      const visitsP = can('visits.manage') ? api<any[]>(`${base}/visits?employeeId=${employeeId}`) : Promise.resolve([]);
      const [tr2, vs] = await Promise.all([trailP, visitsP]);
      setTrail(tr2);
      setVisits((vs as any[]).filter((v) => String(v.checkInAt).slice(0, 10) === day && v.checkInLat != null));
    } catch (e: any) { setErr(e.message); }
    setLoading(false);
  }

  // Draw the map when a trail loads.
  useEffect(() => {
    if (!ref.current || !trail) return;
    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !ref.current) return;
      mapRef.current?.remove();
      const map = L.map(ref.current).setView(pts[0] ?? [11.588, 43.145], 13);
      mapRef.current = map;
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
      if (pts.length) {
        L.polyline(pts, { color: '#2563eb', weight: 3, opacity: 0.8 }).addTo(map);
        L.circleMarker(pts[0], { radius: 7, color: '#15803d', fillColor: '#22c55e', fillOpacity: 1 }).bindPopup(tr('Start', 'Début')).addTo(map);
        L.circleMarker(pts[pts.length - 1], { radius: 7, color: '#b91c1c', fillColor: '#ef4444', fillOpacity: 1 }).bindPopup(tr('End', 'Fin')).addTo(map);
        markerRef.current = L.circleMarker(pts[0], { radius: 9, color: '#111', fillColor: '#f59e0b', fillOpacity: 1, weight: 3 }).addTo(map);
        map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 16 });
      }
      visits.forEach((v, i) => {
        L.marker([Number(v.checkInLat), Number(v.checkInLng)]).addTo(map)
          .bindPopup(`<b>${i + 1}. ${v.client?.legalName ?? ''}</b><br>${hhmm(new Date(v.checkInAt))}${v.checkOutAt ? `–${hhmm(new Date(v.checkOutAt))}` : ''}`);
      });
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trail]);

  // Move the marker to virtual time t.
  useEffect(() => {
    if (!markerRef.current || !times.length) return;
    const now = start + t;
    let i = times.findIndex((x) => x >= now);
    if (i <= 0) i = times.length === 1 ? 0 : 1;
    const a = pts[i - 1] ?? pts[0], b = pts[i] ?? pts[0];
    const span = (times[i] ?? times[i - 1]) - (times[i - 1] ?? times[0]) || 1;
    const f = Math.min(1, Math.max(0, (now - (times[i - 1] ?? times[0])) / span));
    markerRef.current.setLatLng([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }, [t, pts, times, start]);

  // Play loop: replay the whole shift in ~60s at 1×.
  useEffect(() => {
    if (!playing || !duration) return;
    const id = setInterval(() => {
      setT((prev) => {
        const next = prev + (duration / 600) * speed; // 100ms tick, 600 ticks = 60s
        if (next >= duration) { setPlaying(false); return duration; }
        return next;
      });
    }, 100);
    return () => clearInterval(id);
  }, [playing, duration, speed]);

  const clock = duration ? hhmm(new Date(start + t)) : '--:--';

  return (
    <>
      <div className="page-head no-print">
        <div><h1>{tr('Route replay', 'Relecture d’itinéraire')}</h1></div>
        <div className="row">
          {trail && <CsvButton name={`route-${day}`} headers={['Time', 'Latitude', 'Longitude', 'Accuracy']} rows={(trail ?? []).map((p) => [p.recordedAt, p.latitude, p.longitude, p.accuracy ?? ''])} />}
          {trail && <button className="secondary" onClick={() => window.print()}>🖨 {tr('PDF', 'PDF')}</button>}
        </div>
      </div>
      <Card>
        <div className="row no-print">
          <label>{tr('Employee', 'Employé')}
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">{tr('— select —', '— choisir —')}</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <label>{tr('Date', 'Date')}<input type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} /></label>
          <button onClick={load} disabled={!employeeId || loading}>{loading ? tr('Loading…', 'Chargement…') : tr('Load route', 'Charger')}</button>
        </div>
        <ErrorText error={err || latest.error} />
      </Card>

      {trail && (
        <>
          <div className="kpi-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12, margin: '12px 0' }}>
            <Card><div className="kpi-label">{tr('Shift start', 'Début')}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{times.length ? hhmm(new Date(start)) : '—'}</div></Card>
            <Card><div className="kpi-label">{tr('Shift end', 'Fin')}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{times.length ? hhmm(new Date(times[times.length - 1])) : '—'}</div></Card>
            <Card><div className="kpi-label">{tr('Total distance', 'Distance')}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{(distance / 1000).toFixed(1)} km</div></Card>
            <Card><div className="kpi-label">{tr('Working time', 'Durée')}</div><div style={{ fontSize: 22, fontWeight: 700 }}>{Math.floor(duration / 3600000)}h {Math.round((duration % 3600000) / 60000)}m</div></Card>
          </div>
          <Card>
            <div className="row no-print" style={{ alignItems: 'center' }}>
              <button onClick={() => { if (t >= duration) setT(0); setPlaying(!playing); }} disabled={!duration}>{playing ? '⏸ ' + tr('Pause', 'Pause') : '▶ ' + tr('Play', 'Lecture')}</button>
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[1, 2, 4, 8].map((s) => <option key={s} value={s}>{s}×</option>)}</select>
              <input type="range" min={0} max={duration || 1} value={t} onChange={(e) => { setPlaying(false); setT(Number(e.target.value)); }} style={{ flex: 1 }} />
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{clock}</strong>
            </div>
            <div ref={ref} className="map" style={{ height: 480, marginTop: 10 }} />
          </Card>
          <Card title={`${visits.length} ${tr('visits', 'visites')} · ${pts.length} ${tr('points', 'points')}`}>
            {visits.length === 0 ? <p className="muted">{tr('No client visits on this day.', 'Aucune visite ce jour.')}</p> : (
              <ol>{visits.map((v) => <li key={v.id}><strong>{v.client?.legalName}</strong> — {hhmm(new Date(v.checkInAt))}{v.checkOutAt ? `–${hhmm(new Date(v.checkOutAt))}` : ''} <span className="muted">({v.checkInStatus})</span></li>)}</ol>
            )}
          </Card>
        </>
      )}
    </>
  );
}
