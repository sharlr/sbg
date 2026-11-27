'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '@/lib/i18n';
import { APP_VERSION } from '@/lib/theme';
import { AppCredit } from './AppCredit';
import { Icon } from './Icon';
import { ThemeMenu } from './ThemeMenu';

export interface NavGroup { key: string; label: string; icon: string; items: { href: string; label: string }[] }

const OPEN_KEY = 'sbg.navOpen';

/** Shared chrome for every authenticated page: gold collapsible sidebar + top bar. */
export function AppFrame({ subtitle, breadcrumb, groups, user, onLogout, extraTop, profileHref, children }: {
  subtitle: string; breadcrumb: string; groups: NavGroup[]; user: { name: string; role: string; avatar?: string | null }; profileHref: string;
  onLogout: () => void; extraTop?: ReactNode; children: ReactNode;
}) {
  const pathname = usePathname();
  const { tr, locale, setLocale } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const activeGroup = groups.find((g) => g.items.some((i) => pathname === i.href || pathname.startsWith(i.href + '/')))?.key;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState(false);
  const [about, setAbout] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [menu]);

  useEffect(() => {
    const saved: string[] = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]');
    setOpen(new Set([...saved, ...(activeGroup ? [activeGroup] : [])]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);
  const persist = (s: Set<string>) => { setOpen(s); localStorage.setItem(OPEN_KEY, JSON.stringify([...s])); };
  const toggleGroup = (k: string) => { const s = new Set(open); if (s.has(k)) s.delete(k); else s.add(k); persist(s); };
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className="app">
      <aside className={`side no-print ${mobileOpen ? 'open' : ''}`}>
        <div className="logo-block">
          <span className="logo-badge">SBG</span>
          <div className="logo-text">
            <div className="logo-title">Super Business Gestion</div>
            <div className="logo-sub">{subtitle}</div>
            <div className="logo-version">v{APP_VERSION}</div>
          </div>
        </div>
        <div className="side-tools">
          <button onClick={() => persist(new Set(groups.map((g) => g.key)))} title={tr('Expand all', 'Tout déplier')}>+</button>
          <button onClick={() => persist(new Set())} title={tr('Collapse all', 'Tout replier')}>−</button>
        </div>
        <nav className="side-nav">
          {groups.map((g) => {
            const isOpen = open.has(g.key);
            return (
              <div key={g.key} className={`side-group ${g.key === activeGroup ? 'current' : ''}`}>
                <button className="side-group-head" onClick={() => toggleGroup(g.key)} aria-expanded={isOpen}>
                  <span>{g.label}</span><Icon name="chevron" size={14} className={isOpen ? 'rot' : ''} />
                </button>
                {isOpen && g.items.map((i) => {
                  // the most specific matching link wins (Payroll vs Payroll › Payslips)
                  const hit = (h: string) => pathname === h || pathname.startsWith(h + '/');
                  const active = hit(i.href) && !g.items.some((o) => o.href.length > i.href.length && hit(o.href));
                  return (
                    <Link key={i.href} href={i.href} className={`side-link ${active ? 'active' : ''}`}>
                      <Icon name={g.icon} size={16} /><span>{i.label}</span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>
      </aside>
      {mobileOpen && <div className="side-scrim no-print" onClick={() => setMobileOpen(false)} />}
      <div className="main">
        <header className="top no-print">
          <div className="top-left">
            <button className="icon-btn menu-btn" onClick={() => setMobileOpen(true)} aria-label="Menu"><Icon name="menu" /></button>
            <span className="crumb">{breadcrumb}</span>
          </div>
          <div className="top-right">
            {extraTop}
            <ThemeMenu />
            <button className="lang-pill" onClick={() => setLocale(locale === 'fr' ? 'en' : 'fr')} aria-label="Language">
              <Icon name="globe" size={16} /> {locale === 'fr' ? 'FR Français' : 'EN English'}
            </button>
            <div className="user-menu" ref={menuRef}>
              <button className="user-chip" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu}>
                <div className="user-text"><div className="user-name">{user.name}</div><div className="user-role">{user.role}</div></div>
                {user.avatar ? <img className="avatar" src={user.avatar} alt="" /> : <span className="avatar" aria-hidden="true">{initials}</span>}
              </button>
              {menu && (
                <div className="menu-pop" role="menu">
                  <Link href={profileHref} role="menuitem" onClick={() => setMenu(false)}><Icon name="user" size={16} /> {tr('My profile', 'Mon profil')}</Link>
                  <button role="menuitem" onClick={() => { setMenu(false); setAbout(true); }}><Icon name="info" size={16} /> {tr('About the Software', 'À propos du logiciel')}</button>
                </div>
              )}
            </div>
            <button className="icon-btn" onClick={onLogout} title={tr('Log out', 'Déconnexion')} aria-label={tr('Log out', 'Déconnexion')}><Icon name="logout" /></button>
          </div>
        </header>
        <main className="page">{children}</main>
        <AppCredit />
      </div>
      {about && <AboutDialog company={subtitle} onClose={() => setAbout(false)} />}
    </div>
  );
}

function AboutDialog({ company, onClose }: { company: string; onClose: () => void }) {
  const { tr } = useI18n();
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="about-card" role="dialog" aria-modal="true" aria-label={tr('About the Software', 'À propos du logiciel')}>
        <button className="about-close" onClick={onClose} aria-label={tr('Close', 'Fermer')}>✕</button>
        <span className="about-logo">SBG</span>
        <h2>Super Business Gestion</h2>
        <div className="about-company">{company}</div>
        <span className="about-pill">✨ {tr('Built to run your business, end to end', 'Conçu pour piloter toute votre entreprise')}</span>
        <p className="about-desc">
          {tr(
            'Field service and work orders, client IT records, stock, sales, purchasing, payroll, cash & bank, VAT and CNSS/ITS declarations, multi-branch reporting — one system, tailored to how your business actually works. Need something custom built or adapted for your own operations?',
            'Interventions et ordres de travail, parc informatique client, stock, ventes, achats, paie, caisse & banque, déclarations TVA et CNSS/ITS, reporting multi-agences — un seul système, adapté à la façon dont votre entreprise fonctionne vraiment. Besoin d’un développement sur mesure ou d’une adaptation à vos opérations ?',
          )}
        </p>
        <hr />
        <div className="about-by">{tr('Developed by', 'Développé par')}</div>
        <div className="about-dev">Sharl RAJAN</div>
        <a className="about-phone" href="tel:+25377808057">📞 +253 77 80 80 57</a>
        <div className="about-version">v{APP_VERSION}</div>
      </div>
    </div>
  );
}
