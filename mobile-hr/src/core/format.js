// Time / date / number / distance / duration helpers and safe error messages.
export const hhmm = (v) => (v ? new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '—');
export const dateShort = (v) => (v ? new Date(v).toLocaleDateString([], { day: '2-digit', month: 'short' }) : '—');
export const dateTime = (v) => (v ? `${dateShort(v)} ${hhmm(v)}` : '—');
export const isoDay = (d = new Date()) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
export const ago = (v) => {
  if (!v) return '—';
  const s = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
};
export const km = (v) => (v == null ? '—' : `${Number(v).toFixed(1)} km`);
export const duration = (mins) => {
  if (mins == null) return '—';
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return h ? `${h}h ${m}m` : `${m}m`;
};
export const minutesBetween = (a, b) => (a && b ? Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000) : null);

// A readable message from any thrown error (axios or otherwise).
export const errText = (e, t = (x) => x) => {
  const r = e?.response;
  if (r?.data?.error?.message) return r.data.error.message;
  if (r?.status === 401) return t('Session expired, please sign in again.');
  if (r?.status === 403) return t('You do not have access to this.');
  if (e?.message === 'Network Error' || e?.code === 'ERR_NETWORK') return t('Server unreachable. Check the address and your connection.');
  return e?.message || t('Something went wrong.');
};
