// Colours and small visual helpers for SBG - RH.
export const C = {
  bg: '#f1f5f9', card: '#ffffff', border: '#e2e8f0', text: '#0f172a', text2: '#475569', muted: '#94a3b8',
  primary: '#2546A6', primaryDark: '#1b3a8a', accent: '#7c3aed',
  green: '#16a34a', amber: '#f59e0b', red: '#dc2626', blue: '#2563eb', slate: '#64748b',
  onShift: '#16a34a', onBreak: '#f59e0b', gpsOff: '#dc2626', lowBattery: '#ea580c', checkedOut: '#64748b', notIn: '#94a3b8', dayOff: '#a855f7',
};

const AVATAR = ['#2563eb', '#7c3aed', '#db2777', '#16a34a', '#ea580c', '#0891b2', '#ca8a04', '#9333ea'];
export const avatarColor = (name = '') => AVATAR[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR.length];
export const initials = (name = '') => String(name).trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?';

// One colour per team status (see teamStatus.js).
export const statusColor = (s) => ({
  ON_SHIFT: C.onShift, ON_BREAK: C.onBreak, GPS_OFF: C.gpsOff, LOW_BATTERY: C.lowBattery,
  CHECKED_OUT: C.checkedOut, DAY_OFF: C.dayOff, NOT_CHECKED_IN: C.notIn,
}[s] || C.notIn);
