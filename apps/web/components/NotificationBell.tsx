'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RING_ON_LOGIN, ringBell } from '@/lib/bell';
import { date, dateTime } from '@/lib/format';
import { useI18n } from '@/lib/i18n';

interface Item { type: string; id: string; key: string; ringKey: string; seen: boolean; title: string; when: string | null; severity: 'info' | 'warn' | 'bad'; link: string }
const RUNG = 'sbg.rung';
const MUTED = 'sbg.bellMuted';
const ICON: Record<string, string> = { TASK: '☑', MEETING: '👥', REMINDER: '⏰', RECURRING_EXPENSE: '💸', RECURRING_INCOME: '💰', LEAVE_APPROVAL: '🌴' };

/** Snooze choices: [label en, label fr, until()]. */
const SNOOZE: [string, string, () => Date][] = [
  ['10 minutes', '10 minutes', () => new Date(Date.now() + 10 * 60_000)],
  ['1 hour', '1 heure', () => new Date(Date.now() + 3_600_000)],
  ['3 hours', '3 heures', () => new Date(Date.now() + 3 * 3_600_000)],
  ['Tomorrow 8:00', 'Demain 8 h', () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d; }],
  ['Next week', 'Semaine prochaine', () => { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(8, 0, 0, 0); return d; }],
];

/** Top-bar bell: due reminders, meetings, recurring entries to record, leave to approve. Polls every minute. */
export function NotificationBell({ base, href }: { base: string; href: (p: string) => string }) {
  const { tr, locale } = useI18n();
  const [data, setData] = useState<{ count: number; items: Item[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [snoozing, setSnoozing] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [muted, setMuted] = useState(false);
  useEffect(() => setMuted(localStorage.getItem(MUTED) === '1'), []);
  const load = useCallback(() => {
    api<{ count: number; items: Item[] }>(`${base}/notifications`).then(async (d) => {
      setData(d);
      // Ring once per new unread reminder on this device (again after a snooze ends); retry next poll if sound is blocked.
      const unread = d.items.filter((i) => !i.seen);
      const rung: string[] = JSON.parse(localStorage.getItem(RUNG) ?? '[]');
      const fresh = unread.map((i) => i.ringKey).filter((k) => !rung.includes(k));
      const remember = () => localStorage.setItem(RUNG, JSON.stringify([...rung, ...fresh].slice(-500)));
      // Just signed in: ring once if anything is unread, even reminders already rung before.
      if (sessionStorage.getItem(RING_ON_LOGIN)) {
        if (!unread.length || localStorage.getItem(MUTED) === '1' || (await ringBell())) { sessionStorage.removeItem(RING_ON_LOGIN); remember(); }
        return;
      }
      if (!fresh.length) return;
      if (localStorage.getItem(MUTED) !== '1' && !(await ringBell())) return;
      remember();
    }).catch(() => undefined);
  }, [base]);
  const toggleMute = () => { const m = !muted; setMuted(m); localStorage.setItem(MUTED, m ? '1' : '0'); if (!m) void ringBell(); };
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) { setOpen(false); setSnoozing(null); } };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  // Optimistic: update the list at once, then tell the server.
  function markSeen(keys: string[]) {
    if (!keys.length) return;
    setData((d) => d && { count: d.items.filter((i) => !i.seen && !keys.includes(i.key)).length, items: d.items.map((i) => (keys.includes(i.key) ? { ...i, seen: true } : i)) });
    void api(`${base}/notifications/seen`, { method: 'POST', body: { keys } }).catch(() => undefined);
  }
  async function snooze(i: Item, until: Date) {
    setSnoozing(null);
    setData((d) => d && { count: d.items.filter((x) => !x.seen && x.key !== i.key).length, items: d.items.filter((x) => x.key !== i.key) });
    await api(`${base}/notifications/snooze`, { method: 'POST', body: { key: i.key, until: until.toISOString() } }).catch(() => load());
  }

  const when = (v: string | null, type: string) => {
    if (!v) return '';
    const d = new Date(v);
    const dateOnly = type.startsWith('RECURRING') || type === 'LEAVE_APPROVAL';
    return dateOnly ? date(v.slice(0, 10), locale) : dateTime(d, locale);
  };
  const n = data?.count ?? 0;
  const unreadKeys = data?.items.filter((i) => !i.seen).map((i) => i.key) ?? [];
  return (
    <div className="bell" ref={box}>
      <button type="button" className="bell-btn" aria-label={tr(`Notifications (${n} unread)`, `Notifications (${n} non lues)`)} onClick={() => { setOpen(!open); setSnoozing(null); if (!open) load(); }}>
        🔔{n > 0 && <span className="bell-count">{n > 99 ? '99+' : n}</span>}
      </button>
      {open && (
        <div className="bell-pop">
          <div className="bell-head row spread">{tr('Reminders', 'Rappels')}
            <span className="row">
              {unreadKeys.length > 0 && <button type="button" className="link small" onClick={() => markSeen(unreadKeys)}>✓ {tr('Mark all seen', 'Tout marquer vu')}</button>}
              <button type="button" className="link small" onClick={toggleMute} title={muted ? tr('Turn the bell sound on', 'Activer le son') : tr('Mute the bell sound', 'Couper le son')}>{muted ? '🔕' : '🔊'}</button>
            </span>
          </div>
          {!data?.items.length ? <p className="muted bell-empty">{tr('Nothing to do right now.', 'Rien à faire pour le moment.')}</p> : (
            <ul>{data.items.map((i) => (
              <li key={i.key} className={`bell-row ${i.seen ? 'seen' : 'unread'}`}>
                <Link href={href(i.link)} onClick={() => { markSeen([i.key]); setOpen(false); }} className={`bell-item ${i.severity}`}>
                  <span className="bell-icon">{ICON[i.type] ?? '•'}</span>
                  <span><span className="bell-title">{!i.seen && <span className="bell-dot" aria-label={tr('unread', 'non lu')} />}{i.title}</span><span className="muted small">{when(i.when, i.type)}</span></span>
                </Link>
                <button type="button" className="bell-snooze" title={tr('Snooze', 'Reporter')} aria-label={tr('Snooze', 'Reporter')} aria-expanded={snoozing === i.key} onClick={() => setSnoozing(snoozing === i.key ? null : i.key)}>💤</button>
                {snoozing === i.key && (
                  <div className="bell-snooze-menu" role="menu">
                    <div className="muted small">{tr('Remind me again in…', 'Me rappeler dans…')}</div>
                    {SNOOZE.map(([en, fr, until]) => <button type="button" key={en} role="menuitem" onClick={() => snooze(i, until())}>{tr(en, fr)}</button>)}
                  </div>
                )}
              </li>
            ))}</ul>
          )}
        </div>
      )}
    </div>
  );
}
