'use client';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { SIDEBARS, useTheme, type Mode } from '@/lib/theme';
import { Icon } from './Icon';

/** Top-bar palette button: light / dark / auto, and the sidebar colour. */
export function ThemeMenu() {
  const { tr, L } = useI18n();
  const { mode, setMode, sidebar, setSidebar } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  const modes: [Mode, string, string][] = [['light', 'Light', 'Clair'], ['dark', 'Dark', 'Sombre'], ['auto', 'Auto', 'Auto']];
  return (
    <div className="user-menu" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} title={tr('Theme', 'Thème')} aria-label={tr('Theme', 'Thème')} aria-haspopup="menu" aria-expanded={open}><Icon name="palette" /></button>
      {open && (
        <div className="menu-pop theme-pop" role="menu">
          <div className="theme-head">🖥 {tr('Theme', 'Thème')}</div>
          {modes.map(([m, en, fr]) => (
            <label key={m} className="theme-opt"><input type="radio" name="sbg-mode" checked={mode === m} onChange={() => setMode(m)} /> {tr(en, fr)}</label>
          ))}
          <div className="theme-head sep">🎨 {tr('Sidebar', 'Barre latérale')}</div>
          <div className="theme-swatches">
            {SIDEBARS.map(([k, en, fr, css]) => (
              <label key={k} className="theme-opt">
                <input type="radio" name="sbg-side" checked={sidebar === k} onChange={() => setSidebar(k)} />
                <span>{L([en, fr])}<span className="swatch" style={{ background: css }} /></span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
