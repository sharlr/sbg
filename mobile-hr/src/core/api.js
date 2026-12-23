// One function per SBG endpoint the HR app uses. All tenant calls go through T() (/api/v1/t/<slug>/…).
import { http, T } from './session';

const get = async (url, config) => (await http.get(url, config)).data;
const post = async (url, body) => (await http.post(url, body)).data;
const qs = (o) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')); const s = p.toString(); return s ? `?${s}` : ''; };

export const api = {
  me: () => get('/api/v1/auth/me'),
  context: () => get(T('context')),

  // Internal team chat (same endpoints as the web + CEO app).
  chatContacts: () => get(T('chat/contacts')),
  chatThreads: () => get(T('chat/threads')),
  chatUnread: () => get(T('chat/unread-count')).then((d) => d?.count ?? 0).catch(() => 0),
  chatOpen: (userId) => post(T('chat/threads'), { userId }),
  chatMessages: (threadId, after) => get(T(`chat/threads/${threadId}/messages${qs({ after })}`)),
  chatSend: (threadId, body) => post(T(`chat/threads/${threadId}/messages`), { body }),

  // HR monitoring (built in the SBG backend, phase 1+).
  teamStatus: () => get(T('reports/hr/team-status')),
  liveStatus: (id) => get(T(`employees/${id}/live-status`)),
  route: (id, forDate) => get(T(`checkin/route/${id}${forDate ? `?for_date=${forDate}` : ''}`)),

  // Alerts (backend phase 5). Safe no-ops until that ships, so the UI renders empty instead of erroring.
  alerts: (opts = {}) => get(T(`alerts?${new URLSearchParams(Object.entries(opts).filter(([, v]) => v != null && v !== '')).toString()}`)).catch(() => []),
  unreadCount: () => get(T('alerts/unread-count')).then((d) => d?.count ?? 0).catch(() => 0),
  markRead: (id) => post(T(`alerts/${id}/read`)).catch(() => null),
  markAllRead: () => post(T('alerts/mark-all-read')).catch(() => null),
  monitoredEmployees: () => get(T('hr/monitored-employees')).catch(() => ({ employeeIds: [] })),
  setMonitoredEmployees: (employeeIds) => post(T('hr/monitored-employees'), { employeeIds }).catch(() => null),
};
