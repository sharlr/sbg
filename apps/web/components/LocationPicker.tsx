'use client';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';

const DJIBOUTI: [number, number] = [11.588, 43.145];

/**
 * Click the map to drop the site pin, drag it to adjust, or use the device GPS.
 * The circle previews the geofence radius used to validate technician check-ins.
 */
export function LocationPicker({ lat, lng, radius, onPick }: {
  lat: string; lng: string; radius: number; onPick: (lat: number, lng: number) => void;
}) {
  const { tr } = useI18n();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const layers = useRef<{ marker?: any; circle?: any; L?: any }>({});
  const pick = useRef(onPick);
  pick.current = onPick;
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState('');

  const valid = (a: string, b: string) => a !== '' && b !== '' && Number.isFinite(+a) && Number.isFinite(+b) && Math.abs(+a) <= 90 && Math.abs(+b) <= 180;

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    import('leaflet').then((L) => {
      if (cancelled || !el.current || map.current) return;
      const start: [number, number] = valid(lat, lng) ? [+lat, +lng] : DJIBOUTI;
      const m = L.map(el.current, { scrollWheelZoom: true }).setView(start, valid(lat, lng) ? 17 : 13);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(m);
      m.on('click', (e: any) => pick.current(e.latlng.lat, e.latlng.lng));
      map.current = m;
      layers.current.L = L;
      setTimeout(() => m.invalidateSize(), 50); // the modal finishes laying out after mount
      sync();
    });
    return () => { cancelled = true; map.current?.remove(); map.current = null; layers.current = {}; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep pin and geofence circle in sync with the fields.
  function sync() {
    const { L } = layers.current;
    const m = map.current;
    if (!L || !m) return;
    if (!valid(lat, lng)) {
      layers.current.marker?.remove(); layers.current.circle?.remove();
      layers.current.marker = layers.current.circle = undefined;
      return;
    }
    const p: [number, number] = [+lat, +lng];
    if (!layers.current.marker) {
      const icon = L.divIcon({ className: 'pin-icon', html: '<span></span>', iconSize: [26, 26], iconAnchor: [13, 26] });
      layers.current.marker = L.marker(p, { draggable: true, icon, keyboard: true, title: tr('Drag to adjust', 'Glisser pour ajuster') }).addTo(m);
      layers.current.marker.on('dragend', (e: any) => { const ll = e.target.getLatLng(); pick.current(ll.lat, ll.lng); });
    } else layers.current.marker.setLatLng(p);
    if (radius > 0) {
      if (!layers.current.circle) layers.current.circle = L.circle(p, { radius, color: '#1d4ed8', weight: 1.5, fillOpacity: 0.12 }).addTo(m);
      else layers.current.circle.setLatLng(p).setRadius(radius);
    } else { layers.current.circle?.remove(); layers.current.circle = undefined; }
    if (!m.getBounds().contains(p)) m.panTo(p);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(sync, [lat, lng, radius]);

  function locateMe() {
    if (!navigator.geolocation) return setGpsError(tr('GPS is not available on this device.', 'GPS indisponible sur cet appareil.'));
    setLocating(true);
    setGpsError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        pick.current(pos.coords.latitude, pos.coords.longitude);
        map.current?.setView([pos.coords.latitude, pos.coords.longitude], 18);
      },
      () => { setLocating(false); setGpsError(tr('Could not get your position (permission denied or no signal).', 'Position introuvable (autorisation refusée ou pas de signal).')); },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  return (
    <div className="picker">
      <div className="row spread">
        <span className="muted">{tr('Click the map to place the site, or drag the pin.', 'Cliquez sur la carte pour placer le site, ou déplacez l’épingle.')}</span>
        <button type="button" className="ghost" onClick={locateMe} disabled={locating}>
          {locating ? tr('Locating…', 'Localisation…') : tr('Use my current position', 'Utiliser ma position')}
        </button>
      </div>
      {gpsError && <p className="error">{gpsError}</p>}
      <div ref={el} className="picker-map" role="application" aria-label={tr('Site location map', 'Carte de localisation du site')} />
    </div>
  );
}
