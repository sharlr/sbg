import i18n from './i18n';

// The server computes the status string; here we only label and order it.
export const STATUS_LABEL = (s) => ({
  ON_SHIFT: i18n.t('On shift'), ON_BREAK: i18n.t('On break'), GPS_OFF: i18n.t('GPS off'),
  LOW_BATTERY: i18n.t('Low battery'), CHECKED_OUT: i18n.t('Checked out'), DAY_OFF: i18n.t('Day off'),
  NOT_CHECKED_IN: i18n.t('Not checked in'),
}[s] || i18n.t('Not checked in'));

export const IS_ON_SHIFT = (s) => ['ON_SHIFT', 'ON_BREAK', 'GPS_OFF', 'LOW_BATTERY'].includes(s);

// Filter chips shown on the Team screen.
export const FILTERS = [
  { key: 'ALL', label: () => i18n.t('All'), match: () => true },
  { key: 'ON_SHIFT', label: () => i18n.t('On shift'), match: (s) => IS_ON_SHIFT(s) },
  { key: 'NOT_CHECKED_IN', label: () => i18n.t('Not checked in'), match: (s) => s === 'NOT_CHECKED_IN' },
  { key: 'GPS_OFF', label: () => i18n.t('GPS off'), match: (s) => s === 'GPS_OFF' },
  { key: 'CHECKED_OUT', label: () => i18n.t('Checked out'), match: (s) => s === 'CHECKED_OUT' },
];
