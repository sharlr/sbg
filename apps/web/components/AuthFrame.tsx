'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { APP_VERSION } from '@/lib/theme';
import { AppCredit } from './AppCredit';

/** Split-screen frame for login / invitation pages: gold brand panel + form card. */
export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  const { tr, locale, setLocale } = useI18n();
  const [brand, setBrand] = useState<{ name: string | null; logoData: string | null } | null>(null);
  useEffect(() => {
    // ?tenant=slug wins, else the workspace last opened on this browser.
    const slug = new URLSearchParams(location.search).get('tenant') || localStorage.getItem('sbg.tenant');
    if (slug) api<{ name: string | null; logoData: string | null }>(`/auth/branding/${encodeURIComponent(slug)}`).then(setBrand, () => undefined);
  }, []);
  return (
    <div className="auth">
      <aside className="auth-brand">
        <div className="logo-block">
          <span className="logo-badge">SBG</span>
          <div><div className="logo-title">Super Business Gestion</div><div className="logo-sub">v{APP_VERSION}</div></div>
        </div>
        <div className="auth-tagline">
          <h2>{tr('Run your whole business in one place.', 'Pilotez toute votre entreprise au même endroit.')}</h2>
          <p>{tr('Field service, stock, sales, accounting and payroll — one secure platform.', 'Interventions, stock, ventes, comptabilité et paie — une seule plateforme sécurisée.')}</p>
        </div>
      </aside>
      <main className="auth-main">
        <button className="lang-pill auth-lang" onClick={() => setLocale(locale === 'fr' ? 'en' : 'fr')}>{locale === 'fr' ? 'EN English' : 'FR Français'}</button>
        <section className="auth-card">
          {brand?.logoData && <img className="auth-tenant-logo" src={brand.logoData} alt={brand.name ?? ''} />}
          <h1>{title}</h1>
          {children}
        </section>
        <AppCredit />
      </main>
    </div>
  );
}
