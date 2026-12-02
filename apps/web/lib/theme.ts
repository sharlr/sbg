'use client';
import { useCallback, useEffect, useState } from 'react';

export const APP_VERSION = '20261202051157';
export type Mode = 'light' | 'dark' | 'auto';
const KEY = 'sbg.theme';
const SIDE_KEY = 'sbg.sidebar';

/** Sidebar colour schemes: [key, English, French, swatch CSS]. Swatches mirror the [data-sidebar] rules in globals.css. */
export const SIDEBARS: [string, string, string, string][] = [
  ['gold', 'Gold', 'Or', 'linear-gradient(135deg,#8c6a1c,#d8b047,#6a4f15)'],
  ['gradient', 'Gradient', 'Dégradé', 'linear-gradient(180deg,#a78bfa,#60a5fa)'],
  ['blue', 'Blue', 'Bleu', '#1e3a8a'],
  ['purple', 'Purple', 'Violet', '#581c87'],
  ['green', 'Green', 'Vert', '#14532d'],
  ['teal', 'Teal', 'Sarcelle', '#115e59'],
  ['red', 'Burgundy', 'Bordeaux', '#7f1d1d'],
  ['orange', 'Sunset', 'Coucher de soleil', 'linear-gradient(180deg,#f97316,#be123c)'],
  ['ocean', 'Ocean', 'Océan', 'linear-gradient(180deg,#0ea5e9,#1e3a8a)'],
  ['slate', 'Graphite', 'Graphite', '#1f2937'],
  ['black', 'Black', 'Noir', '#0a0a0a'],
];

const resolve = (m: Mode) => (m === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : m);

/** Theme (light / dark / follow the device) and sidebar colour, stored per device. */
export function useTheme() {
  const [mode, setModeState] = useState<Mode>('auto');
  const [sidebar, setSidebarState] = useState('gold');
  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    setModeState(saved === 'light' || saved === 'dark' ? saved : 'auto');
    setSidebarState(localStorage.getItem(SIDE_KEY) || 'gold');
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = resolve(mode);
    if (mode !== 'auto') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => { document.documentElement.dataset.theme = resolve('auto'); };
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [mode]);
  const setMode = useCallback((m: Mode) => {
    if (m === 'auto') localStorage.removeItem(KEY); else localStorage.setItem(KEY, m);
    setModeState(m);
  }, []);
  const setSidebar = useCallback((s: string) => {
    localStorage.setItem(SIDE_KEY, s);
    document.documentElement.dataset.sidebar = s;
    setSidebarState(s);
  }, []);
  return { mode, setMode, sidebar, setSidebar };
}
