// One function per SBG endpoint the CEO app uses. All tenant calls go through T() (/api/v1/t/<slug>/…).
import { http, T } from './session';

const get = async (url, config) => (await http.get(url, config)).data;
const post = async (url, body) => (await http.post(url, body)).data;
const qs = (o) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')); const s = p.toString(); return s ? `?${s}` : ''; };

export const api = {
  me: () => get('/api/v1/auth/me'),
  context: () => get(T('context')),

  // Executive dashboard & reports (existing SBG backend). Call dashboard with a range for Today / MTD / YTD.
  dashboard: (from, to) => get(T(`dashboard${qs({ from, to })}`)),
  report: (name, params = {}) => get(T(`reports/${name}${qs(params)}`)),

  // Team status (owner holds the monitoring permissions).
  teamStatus: () => get(T('reports/hr/team-status')),
  attendanceOverview: () => get(T('attendance/overview')), // leave-aware present/absent/on-leave today
  liveStatus: (id) => get(T(`employees/${id}/live-status`)),
  route: (id, forDate) => get(T(`checkin/route/${id}${forDate ? `?for_date=${forDate}` : ''}`)),

  // Internal chat.
  chatContacts: () => get(T('chat/contacts')),
  chatThreads: () => get(T('chat/threads')),
  chatUnread: () => get(T('chat/unread-count')).then((d) => d?.count ?? 0).catch(() => 0),
  chatOpen: (userId) => post(T('chat/threads'), { userId }),
  chatMessages: (threadId, after) => get(T(`chat/threads/${threadId}/messages${qs({ after })}`)),
  chatSend: (threadId, body) => post(T(`chat/threads/${threadId}/messages`), { body }),
};
