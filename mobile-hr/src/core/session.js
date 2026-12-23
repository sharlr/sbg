import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

// Saved login ("remember me"): email + password kept in the OS keystore (encrypted at rest), not AsyncStorage.
const CRED_KEY = 'nt_cred';
export async function getSavedLogin() {
  try { const v = await SecureStore.getItemAsync(CRED_KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}
export async function saveLogin(email, password) {
  try { await SecureStore.setItemAsync(CRED_KEY, JSON.stringify({ email, password })); } catch {}
}
export async function clearSavedLogin() {
  try { await SecureStore.deleteItemAsync(CRED_KEY); } catch {}
}

// Keys kept on the phone.
const K = { site: 'nt_site', slug: 'nt_slug', company: 'nt_company', token: 'nt_token', user: 'nt_user', lang: 'nt_lang', langPicked: 'nt_lang_picked' };

// In-memory copy, loaded once at startup.
export const S = { site: '', slug: '', company: null, token: '', user: null };

// Normalise what the user types: an IP[:port] → http://, a domain → https://.
export function normalizeServer(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const host = s.split('/')[0];
  const isIp = /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(host) || /^localhost(:\d+)?$/.test(host);
  return `${isIp ? 'http' : 'https'}://${s}`;
}

// One axios instance; baseURL and token are applied per request from S.
export const http = axios.create({ timeout: 20000 });
http.interceptors.request.use((cfg) => {
  cfg.baseURL = S.site;
  if (S.token) cfg.headers.Authorization = `Bearer ${S.token}`;
  return cfg;
});
let onExpire = null;
export const setOnExpire = (fn) => { onExpire = fn; };
http.interceptors.response.use((r) => r, async (e) => {
  if (e?.response?.status === 401 && S.token) { await clearLogin(); onExpire?.(); }
  return Promise.reject(e);
});

// Tenant-scoped path helper: /api/v1/t/<slug>/<rest>
export const T = (rest) => `/api/v1/t/${S.slug}/${rest.replace(/^\/+/, '')}`;

export async function boot() {
  const [[, site], [, slug], [, company], [, token], [, user]] = await AsyncStorage.multiGet([K.site, K.slug, K.company, K.token, K.user]);
  S.site = site || ''; S.slug = slug || ''; S.company = company ? JSON.parse(company) : null;
  S.token = token || ''; S.user = user ? JSON.parse(user) : null;
}

export const hasSetup = () => !!(S.site && S.slug);
export const isLoggedIn = () => !!S.token;

/** Validate a server + company code; returns the branding (name, logo) or throws. */
export async function connect(serverRaw, slugRaw) {
  const site = normalizeServer(serverRaw);
  const slug = String(slugRaw || '').trim().toLowerCase();
  if (!site || !slug) throw new Error('Enter the server address and company code');
  const { data } = await axios.get(`${site}/api/v1/auth/branding/${slug}`, { timeout: 15000 });
  if (!data || !data.name) { const e = new Error('Company not found'); e.notFound = true; throw e; }
  S.site = site; S.slug = slug; S.company = data;
  await AsyncStorage.multiSet([[K.site, site], [K.slug, slug], [K.company, JSON.stringify(data)]]);
  return data;
}

/** HR app is for managers/HR/admins: they must hold at least one monitoring permission. */
const HR_PERMS = ['attendance.manage', 'visits.manage', 'employees.read', 'payroll.read', 'users.manage'];

export async function login(email, password) {
  const { data } = await http.post('/api/v1/auth/login', { email: String(email).trim(), password });
  if (!data?.token) throw new Error('Login failed');
  S.token = data.token;
  // Confirm this account may use the HR app (holds a monitoring permission in this company).
  const ctx = (await http.get(T('context'))).data;
  const perms = new Set(ctx?.permissions || []);
  if (!HR_PERMS.some((p) => perms.has(p))) {
    S.token = '';
    const e = new Error('This app is for HR, managers and admins. Field staff should use the Employee app.');
    e.wrongApp = true; throw e;
  }
  const user = { id: ctx?.employee?.id || null, name: ctx?.user?.name || email, roles: ctx?.user?.roles || [], perms: [...perms], locale: ctx?.company?.defaultLocale || 'en' };
  S.user = user;
  await AsyncStorage.multiSet([[K.token, data.token], [K.user, JSON.stringify(user)]]);
  return user;
}

export async function clearLogin() {
  S.token = ''; S.user = null;
  await AsyncStorage.multiRemove([K.token, K.user]);
}

export async function logout() {
  try { await http.post('/api/v1/auth/logout'); } catch {}
  await clearLogin();
}

export async function forgetCompany() {
  await clearLogin();
  await clearSavedLogin(); // changing company forgets the saved credentials too
  S.site = ''; S.slug = ''; S.company = null;
  await AsyncStorage.multiRemove([K.site, K.slug, K.company]);
}

export const getLang = async () => (await AsyncStorage.getItem(K.lang)) || null;
export const setLang = async (lng, picked = true) => AsyncStorage.multiSet([[K.lang, lng], [K.langPicked, picked ? '1' : '']]);
export const langPicked = async () => (await AsyncStorage.getItem(K.langPicked)) === '1';
