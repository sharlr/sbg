'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { TRIP_PURPOSES, tripPurpose } from '@/components/Trips';
import { SignaturePad } from '@/components/SignaturePad';
import { useTenant } from '@/components/TenantShell';
import { Badge, Card, ErrorText, useAction, useApi } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { date } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Fix { lat: number | null; lng: number | null; accuracy: number | null }
const QUEUE_KEY = 'sbg.punchQueue';
const POS_QUEUE = 'sbg.posQueue';

/**
 * Silently records the employee's position every few minutes, on or off the clock, and sends it to the server.
 * Foreground + whenever the app is in memory (interval, reconnect, tab shown). A PWA cannot sample when fully closed —
 * that needs a native app. The phone still shows the one-time browser location prompt; no app can bypass it.
 */
function useLocationTrail(base: string) {
  useEffect(() => {
    if (!base || !navigator.geolocation) return;
    const read = (): any[] => { try { return JSON.parse(localStorage.getItem(POS_QUEUE) ?? '[]'); } catch { return []; } };
    const flush = async () => {
      let q = read();
      while (q.length && navigator.onLine) {
        try {
          const batch = q.slice(0, 200);
          await api(`${base}/my/positions`, { method: 'POST', body: { positions: batch } });
          q = q.slice(batch.length);
          localStorage.setItem(POS_QUEUE, JSON.stringify(q));
        } catch { return; } // network/server down: keep the queue for the next attempt
      }
    };
    const sample = () => navigator.geolocation.getCurrentPosition((p) => {
      const q = read();
      q.push({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, recordedAt: new Date().toISOString() });
      localStorage.setItem(POS_QUEUE, JSON.stringify(q.slice(-500))); // cap offline growth
      void flush();
    }, () => {}, { enableHighAccuracy: false, timeout: 30_000, maximumAge: 60_000 });
    sample();
    const timer = setInterval(sample, 120_000); // every 2 minutes
    const onVisible = () => { if (document.visibilityState === 'visible') { sample(); void flush(); } };
    window.addEventListener('online', flush);
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); window.removeEventListener('online', flush); document.removeEventListener('visibilitychange', onVisible); };
  }, [base]);
}

/** Best-effort GPS fix; resolves with nulls when unavailable/denied (the server classifies it). */
function getFix(): Promise<Fix> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ lat: null, lng: null, accuracy: null });
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve({ lat: null, lng: null, accuracy: null }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

export default function MobilePage() {
  const { base, ctx, can, href } = useTenant();
  const { tr, locale } = useI18n();
  // Installing from here installs the dedicated employee app ("Nexus SBG - E"), not the full back-office PWA.
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const prev = link?.getAttribute('href');
    link?.setAttribute('href', '/employee.webmanifest');
    const prevTitle = document.title;
    document.title = 'Nexus SBG - E';
    return () => { if (link && prev) link.setAttribute('href', prev); document.title = prevTitle; };
  }, []);
  useLocationTrail(can('attendance.self') ? base : ''); // every employee app user; empty base = no-op
  if (!ctx.employee) {
    return <Card><p className="error">{tr('Your account is not linked to an employee profile. Ask HR to link it.', 'Votre compte n’est lié à aucune fiche employé. Demandez aux RH de la lier.')}</p></Card>;
  }
  const clientit = can('clientit.read') || can('clientit.write');
  const credentials = can('credentials.read') || can('credentials.write');
  return (
    <div className="mobile">
      <h1>{tr('Hello', 'Bonjour')} {ctx.employee.firstName}</h1>
      {can('attendance.self') && <Attendance base={base} tr={tr} locale={locale} />}
      {can('visits.self') && <Visits base={base} tr={tr} locale={locale} />}
      {(can('attendance.self') || can('visits.self')) && <Trips base={base} tr={tr} locale={locale} />}
      {(clientit || credentials) && (
        <Card title={tr('Client records', 'Dossiers clients')}>
          <div className="big-buttons">
            {clientit && <Link className="button" href={href('client-inventory')}>🖥️ {tr('Client inventory', 'Inventaire client')}</Link>}
            {credentials && <Link className="button" href={href('client-credentials')}>🔑 {tr('Client credentials', 'Identifiants client')}</Link>}
          </div>
        </Card>
      )}
    </div>
  );
}

type Tr = (en: string, fr: string) => string;

function Attendance({ base, tr, locale }: { base: string; tr: Tr; locale: string }) {
  const me = useApi<{ events: any[]; days: any[]; next: string[] }>(`${base}/attendance/me`);
  const act = useAction();
  const [queued, setQueued] = useState(0);

  const sync = useCallback(async () => {
    const q: any[] = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]');
    const rest: any[] = [];
    for (const item of q) {
      try { await api(`${base}/attendance/punch`, { method: 'POST', body: { ...item, captureMode: 'SYNCED' } }); }
      catch (e) { if (!(e instanceof ApiError)) rest.push(item); } // keep only network failures; server rejections are final
    }
    localStorage.setItem(QUEUE_KEY, JSON.stringify(rest));
    setQueued(rest.length);
    if (q.length !== rest.length) await me.reload();
  }, [base, me]);

  useEffect(() => {
    setQueued(JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]').length);
    window.addEventListener('online', sync);
    return () => window.removeEventListener('online', sync);
  }, [sync]);

  async function punch(eventType: string) {
    const fix = await getFix();
    const body = { eventType, ...fix, deviceTimestamp: new Date().toISOString() };
    if (!navigator.onLine) {
      const q = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]');
      localStorage.setItem(QUEUE_KEY, JSON.stringify([...q, body]));
      setQueued(q.length + 1);
      return;
    }
    if (await act.run(() => api(`${base}/attendance/punch`, { method: 'POST', body }))) await me.reload();
  }

  const labels: Record<string, string> = {
    PUNCH_IN: tr('Punch in', 'Pointer l’arrivée'), PUNCH_OUT: tr('Punch out', 'Pointer le départ'),
    BREAK_START: tr('Start break', 'Début de pause'), BREAK_END: tr('End break', 'Fin de pause'),
  };
  const today = me.data?.days[0];
  return (
    <Card title={tr('Attendance', 'Pointage')}>
      <div className="big-buttons">
        {me.data?.next.map((t) => <button key={t} className={t === 'PUNCH_OUT' ? 'secondary' : ''} onClick={() => punch(t)} disabled={act.busy}>{labels[t]}</button>)}
      </div>
      {queued > 0 && <p className="muted">{tr(`${queued} punch(es) saved offline — will sync when online.`, `${queued} pointage(s) hors ligne — synchronisation au retour du réseau.`)} <button className="link" onClick={sync}>{tr('Sync now', 'Synchroniser')}</button></p>}
      <ErrorText error={act.error || me.error} />
      {today && <p>{tr('Today', 'Aujourd’hui')}: <strong>{Math.floor(today.minutes / 60)} h {today.minutes % 60} min</strong></p>}
      <ul className="timeline">
        {me.data?.events.slice(0, 8).map((e) => (
          <li key={e.id}>{date(e.eventTimestamp, locale, true)} · {labels[e.eventType]} <Badge value={e.validationStatus} />{e.captureMode === 'SYNCED' && <Badge value="SYNCED" />}</li>
        ))}
      </ul>
    </Card>
  );
}

function Visits({ base, tr, locale }: { base: string; tr: Tr; locale: string }) {
  const visits = useApi<any[]>(`${base}/visits`);
  const open = visits.data?.find((v) => v.status === 'IN_PROGRESS');
  return (
    <>
      {open ? <CheckOut base={base} visit={open} tr={tr} onDone={visits.reload} /> : <CheckIn base={base} tr={tr} onDone={visits.reload} />}
      <Card title={tr('My recent visits', 'Mes visites récentes')}>
        <ul className="timeline">
          {visits.data?.slice(0, 10).map((v) => (
            <li key={v.id}>{date(v.checkInAt, locale, true)} · {v.client.legalName} <Badge value={v.status} /> <Badge value={v.checkInStatus} /></li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function CheckIn({ base, tr, onDone }: { base: string; tr: Tr; onDone: () => void }) {
  const locations = useApi<any[]>(`${base}/my/locations`);
  const orders = useApi<any[]>(`${base}/my/work-orders`);
  const [locationId, setLocationId] = useState('');
  const [workOrderId, setWorkOrderId] = useState('');
  const [needExplanation, setNeedExplanation] = useState('');
  const [explanation, setExplanation] = useState('');
  const act = useAction();
  const loc = locations.data?.find((l) => l.id === locationId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const fix = await getFix();
    try {
      await api(`${base}/visits/check-in`, {
        method: 'POST',
        body: { clientLocationId: locationId, ...(workOrderId && { workOrderId }), ...fix, deviceTimestamp: new Date().toISOString(), ...(explanation && { explanation }) },
      });
      setNeedExplanation(''); setExplanation(''); onDone();
    } catch (err: any) {
      if (err instanceof ApiError && err.code === 'EXPLANATION_REQUIRED') setNeedExplanation(err.message);
      else act.setError(err.message);
    }
  }

  return (
    <Card title={tr('Start a client visit', 'Démarrer une visite client')}>
      <form onSubmit={submit}>
        {!!orders.data?.length && (
          <label>{tr('Work order', 'Ordre d’intervention')}
            <select value={workOrderId} onChange={(e) => {
              setWorkOrderId(e.target.value);
              const wo = orders.data!.find((o) => o.id === e.target.value);
              if (wo?.clientLocationId) setLocationId(wo.clientLocationId);
            }}>
              <option value="">{tr('— none —', '— aucun —')}</option>
              {orders.data.map((o) => <option key={o.id} value={o.id}>{o.number} · {o.client.legalName} · {o.title}</option>)}
            </select>
          </label>
        )}
        <label>{tr('Client site', 'Site client')}
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)} required>
            <option value="">{tr('— select —', '— choisir —')}</option>
            {locations.data?.map((l) => <option key={l.id} value={l.id}>{l.client.legalName} · {l.label}</option>)}
          </select>
        </label>
        {loc && <p className="muted">{tr('Geofence radius', 'Rayon autorisé')}: {loc.radiusMeters} m</p>}
        {needExplanation && (
          <label className="warn">{needExplanation}
            <textarea value={explanation} onChange={(e) => setExplanation(e.target.value)} required rows={2} placeholder={tr('Why are you outside the site?', 'Pourquoi êtes-vous hors du site ?')} />
          </label>
        )}
        <ErrorText error={act.error || locations.error} />
        <button className="wide">{tr('Check in (GPS)', 'Arrivée (GPS)')}</button>
      </form>
    </Card>
  );
}

function CheckOut({ base, visit, tr, onDone }: { base: string; visit: any; tr: Tr; onDone: () => void }) {
  const items = useApi<{ id: string; label: string }[]>(`${base}/r/items/options`);
  const [materials, setMaterials] = useState<{ itemId: string; qty: string }[]>([]);
  const [signature, setSignature] = useState<string | null>(null);
  const act = useAction();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const fix = await getFix();
    const ok = await act.run(() => api(`${base}/visits/${visit.id}/check-out`, {
      method: 'POST',
      body: {
        ...fix, deviceTimestamp: new Date().toISOString(), workDescription: f.get('workDescription'),
        materials: materials.filter((m) => m.itemId && Number(m.qty) > 0).map((m) => ({ itemId: m.itemId, qty: Number(m.qty) })),
        ...(signature && { signatureData: signature, signedBy: f.get('signedBy') || undefined }),
      },
    }));
    if (ok) onDone();
  }

  return (
    <Card title={`${tr('Visit in progress', 'Visite en cours')} · ${visit.client.legalName}`}>
      <form onSubmit={submit}>
        <label>{tr('Work performed', 'Travaux réalisés')} *<textarea name="workDescription" rows={4} required minLength={3} /></label>
        <fieldset>
          <legend>{tr('Materials installed / used', 'Matériel installé / utilisé')}</legend>
          {materials.map((m, i) => (
            <div key={i} className="row">
              <select value={m.itemId} onChange={(e) => setMaterials(materials.map((x, j) => (j === i ? { ...x, itemId: e.target.value } : x)))}>
                <option value="">—</option>
                {items.data?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <input className="qty" type="number" min="0.001" step="any" value={m.qty} onChange={(e) => setMaterials(materials.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
              <button type="button" className="link danger" onClick={() => setMaterials(materials.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
          <button type="button" className="secondary" onClick={() => setMaterials([...materials, { itemId: '', qty: '1' }])}>+ {tr('Add material', 'Ajouter du matériel')}</button>
        </fieldset>
        <label>{tr('Signed by', 'Signataire')}<input name="signedBy" /></label>
        <SignaturePad onChange={setSignature} />
        <ErrorText error={act.error} />
        <button className="wide" disabled={act.busy}>{tr('Check out & submit report', 'Départ & envoyer le rapport')}</button>
      </form>
    </Card>
  );
}

function Trips({ base, tr, locale }: { base: string; tr: Tr; locale: string }) {
  const trips = useApi<any[]>(`${base}/trips?mine=1`);
  const open = trips.data?.find((t) => t.status === 'IN_PROGRESS');
  const [later, setLater] = useState(false);
  const act = useAction();
  const reload = () => void trips.reload();

  async function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const common = { purpose: f.purpose, destination: f.destination, ...(f.contactName && { contactName: f.contactName }), ...(f.contactPhone && { contactPhone: f.contactPhone }), ...(f.plan && { plan: f.plan }) };
    const body = later
      ? { ...common, startAt: new Date(f.startAt).toISOString(), endAt: new Date(f.endAt).toISOString(), outcome: f.outcome, ...(f.amountSpent && { amountSpent: f.amountSpent }) }
      : { ...common, ...(await getFix()), deviceTimestamp: new Date().toISOString() };
    if (await act.run(() => api(`${base}/trips`, { method: 'POST', body }))) { setLater(false); reload(); }
  }
  async function end(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const fix = await getFix();
    if (await act.run(() => api(`${base}/trips/${open.id}/end`, { method: 'POST', body: { ...fix, deviceTimestamp: new Date().toISOString(), outcome: f.outcome, ...(f.amountSpent && { amountSpent: f.amountSpent }) } }))) reload();
  }

  return (
    <>
      {open ? (
        <Card title={`${tr('Out of office', 'Hors du bureau')} · ${tripPurpose(open.purpose, locale)}`}>
          <p>{open.destination}{open.contactName && ` · ${open.contactName}`}<br /><span className="muted">{tr('Since', 'Depuis')} {date(open.startAt, locale, true)}</span></p>
          <form onSubmit={end}>
            <label>{tr('Outcome / what was done', 'Résultat / ce qui a été fait')} *<textarea name="outcome" rows={3} required minLength={3} placeholder={tr('e.g. Bought 2 switches; met the IT manager, quote requested…', 'ex. Acheté 2 switchs ; rencontré le DSI, devis demandé…')} /></label>
            {open.purpose === 'PURCHASE' && <label>{tr('Amount spent', 'Montant dépensé')}<input name="amountSpent" inputMode="decimal" pattern="\d{1,14}(\.\d{1,4})?" /></label>}
            <ErrorText error={act.error} />
            <button className="wide" disabled={act.busy}>{tr('Back — end trip (GPS)', 'Retour — fin de sortie (GPS)')}</button>
          </form>
        </Card>
      ) : (
        <Card title={tr('Going out during work hours?', 'Sortie pendant les heures de travail ?')}>
          <form onSubmit={start} key={String(later)}>
            <label>{tr('Purpose', 'Motif')} *<select name="purpose" required>{TRIP_PURPOSES.map(([c, en, fr, i]) => <option key={c} value={c}>{i} {tr(en, fr)}</option>)}</select></label>
            <label>{tr('Where (shop, company, site address)', 'Où (magasin, société, adresse du site)')} *<input name="destination" required minLength={2} maxLength={300} /></label>
            <div className="grid2">
              <label>{tr('Contact person', 'Personne rencontrée')}<input name="contactName" maxLength={200} /></label>
              <label>{tr('Phone', 'Téléphone')}<input name="contactPhone" type="tel" maxLength={40} /></label>
            </div>
            <label>{tr('Plan / notes', 'Objectif / notes')}<textarea name="plan" rows={2} maxLength={5000} /></label>
            {later && <>
              <div className="grid2">
                <label>{tr('Left at', 'Parti à')} *<input name="startAt" type="datetime-local" required /></label>
                <label>{tr('Back at', 'Revenu à')} *<input name="endAt" type="datetime-local" required /></label>
              </div>
              <label>{tr('Outcome / what was done', 'Résultat / ce qui a été fait')} *<textarea name="outcome" rows={3} required minLength={3} /></label>
              <label>{tr('Amount spent', 'Montant dépensé')}<input name="amountSpent" inputMode="decimal" pattern="\d{1,14}(\.\d{1,4})?" /></label>
            </>}
            <ErrorText error={act.error} />
            <button className="wide" disabled={act.busy}>{later ? tr('Save trip', 'Enregistrer la sortie') : tr('Leave now (GPS)', 'Partir maintenant (GPS)')}</button>
            <button type="button" className="link" onClick={() => setLater(!later)}>{later ? tr('Start a trip now instead', 'Plutôt démarrer une sortie maintenant') : tr('Forgot? Record a past trip', 'Oublié ? Enregistrer une sortie passée')}</button>
          </form>
        </Card>
      )}
      {!!trips.data?.length && (
        <Card title={tr('My recent trips', 'Mes sorties récentes')}>
          <ul className="timeline">
            {trips.data.slice(0, 8).map((t) => (
              <li key={t.id}>{date(t.startAt, locale, true)} · {tripPurpose(t.purpose, locale)} · {t.destination} <Badge value={t.status} />{t.captureMode === 'MANUAL' && <Badge value="MANUAL" />}</li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
