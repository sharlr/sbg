'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, type Me } from '@/lib/api';
import { setDateConfig } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { AppFrame, type NavGroup } from './AppFrame';
import { NotificationBell } from './NotificationBell';

export interface TenantCtx {
  tenant: { slug: string; name: string };
  company: { displayName: string; legalName: string; baseCurrency: string; timezone: string; defaultLocale: string; address?: string; phone?: string; email?: string; taxId?: string; lockDate?: string | null } | null;
  employee: { id: string; code: string; firstName: string; lastName: string } | null;
  permissions: string[];
  user: { name: string; roles: string[] };
  dates?: { dateFormat: string; timeFormat: string; timezone: string };
}
interface Value { ctx: TenantCtx; me: Me; slug: string; base: string; href: (p: string) => string; can: (...p: string[]) => boolean; reload: () => void }

const Ctx = createContext<Value | null>(null);
export function useTenant() {
  const v = useContext(Ctx);
  if (!v) throw new Error('TenantShell missing');
  return v;
}

type NavItem = [path: string, en: string, fr: string, perms: string[] | null];
const NAV: [key: string, en: string, fr: string, icon: string, items: NavItem[]][] = [
  ['dash', 'Dashboards', 'Tableaux de bord', 'dashboard', [
    ['dashboard', 'Business overview', 'Vue d’ensemble', null],
    ['m', 'My work (mobile)', 'Mon travail (mobile)', ['attendance.self', 'visits.self']],
    ['tasks', 'Tasks & meetings', 'Tâches & réunions', null],
    ['messages', 'Messages', 'Messages', null],
    ['notes', 'Notes', 'Notes', ['notes.read']],
  ]],
  ['crm', 'Customers', 'Clients', 'users', [
    ['r/clients', 'Clients', 'Clients', ['clients.read']],
    ['r/client-locations', 'Client sites', 'Sites clients', ['clients.read']],
    ['r/client-contacts', 'Contacts', 'Contacts', ['clients.read']],
    ['r/contracts', 'Support contracts', 'Contrats de support', ['clients.read', 'sales.read']],
    ['client-inventory', 'Client inventory', 'Inventaire client', ['clientit.read']],
    ['r/asset-categories', 'Inventory categories', 'Catégories d’inventaire', ['clientit.write']],
    ['client-credentials', 'Client credentials', 'Identifiants clients', ['credentials.read']],
    ['r/client-changes', 'Change log', 'Historique des changements', ['clientit.read']],
  ]],
  ['field', 'Field operations', 'Interventions', 'truck', [
    ['r/work-orders', 'Work orders', 'Ordres d’intervention', ['workorders.read', 'workorders.write', 'visits.manage']],
    ['visits', 'Client visits', 'Visites clients', ['visits.manage', 'visits.self']],
    ['trips', 'Out-of-office trips', 'Sorties hors bureau', ['visits.manage', 'attendance.manage', 'visits.self', 'attendance.self']],
    ['map', 'GPS map', 'Carte GPS', ['visits.manage']],
    ['route-replay', 'Route replay', 'Relecture d’itinéraire', ['attendance.manage', 'visits.manage']],
    ['activity-log', 'Activity log', 'Journal d’activité', ['attendance.manage', 'visits.manage']],
    ['knowledge', 'Knowledge library', 'Bibliothèque technique', null],
  ]],
  ['buying', 'Buying', 'Achats', 'cart', [
    ['r/suppliers', 'Suppliers', 'Fournisseurs', ['suppliers.read', 'purchasing.read']],
    ['docs/purchases', 'Supplier bills', 'Factures fournisseurs', ['purchasing.read', 'purchasing.write']],
  ]],
  ['selling', 'Selling', 'Ventes', 'tag', [
    ['docs/quotations', 'Quotations', 'Devis', ['sales.read']],
    ['docs/invoices', 'Customer invoices', 'Factures clients', ['sales.read', 'payments.read']],
    ['recurring-invoices', 'Recurring invoices', 'Factures récurrentes', ['sales.read', 'sales.write']],
    ['payments', 'Payments', 'Règlements', ['payments.read', 'payments.write']],
    ['statement', 'Customer statement', 'Relevé client', ['sales.read', 'payments.read', 'reports.financial']],
  ]],
  ['stock', 'Stock', 'Stock', 'box', [
    ['r/items', 'Items & services', 'Articles & services', ['inventory.read', 'sales.read', 'purchasing.read']],
    ['r/item-categories', 'Categories', 'Catégories', ['inventory.read']],
    ['r/warehouses', 'Warehouses', 'Entrepôts', ['inventory.read']],
    ['stock', 'Stock & movements', 'Stock & mouvements', ['inventory.read']],
    ['deliveries', 'Deliveries', 'Livraisons', ['inventory.read', 'sales.read']],
  ]],
  ['hr', 'HR', 'RH', 'briefcase', [
    ['employees', 'Employees', 'Employés', ['employees.read']],
    ['attendance', 'Attendance', 'Présences', ['attendance.manage']],
    ['leave', 'Leave', 'Congés', null],
    ['r/departments', 'Departments', 'Départements', ['employees.read']],
    ['r/designations', 'Positions', 'Postes', ['employees.read']],
    ['payroll', 'Payroll', 'Paie', ['payroll.read']],
    ['payroll/payslips', 'Payslips', 'Bulletins de paie', ['payroll.read']],
    ['payroll/inputs', 'Payroll inputs', 'Saisies de paie', ['payroll.read']],
    ['r/its-brackets', 'ITS brackets', 'Barème ITS', ['payroll.read']],
    ['payroll/advances', 'Salary advances', 'Avances sur salaire', ['payroll.read']],
  ]],
  ['finance', 'Finance', 'Finance', 'bank', [
    ['banking', 'Bank & cash', 'Banque & caisse', ['banking.read']],
    ['expenses', 'Expenses', 'Dépenses', ['expenses.read', 'expenses.approve']],
    ['recurring?tab=entries', 'Recurring expenses & income', 'Dépenses & revenus récurrents', ['expenses.read', 'expenses.write', 'payments.read', 'payments.write']],
    ['journals', 'Journal entries', 'Écritures', ['accounting.read']],
    ['accounts', 'Chart of accounts', 'Plan comptable', ['accounting.read']],
    ['exchange-rates', 'Exchange rates', 'Taux de change', ['accounting.read', 'accounting.write', 'payments.write']],
    ['r/tax-categories', 'Tax categories', 'Taxes', ['accounting.read', 'accounting.write']],
  ]],
  ['reports', 'Reports', 'Rapports', 'chart', [['reports', 'All reports', 'Tous les rapports', ['reports.operational', 'reports.financial']]]],
  ['system', 'System manager', 'Administration', 'settings', [
    ['settings/users', 'Users', 'Utilisateurs', ['users.manage']],
    ['settings/sessions', 'Connected users', 'Utilisateurs connectés', ['users.manage']],
    ['settings/roles', 'Roles & permissions', 'Rôles & permissions', ['roles.manage']],
    ['audit', 'Audit trail', 'Piste d’audit', ['audit.read']],
    ['settings/organisation', 'Organisation', 'Organisation', ['settings.manage']],
    ['settings/company', 'Company settings', 'Paramètres société', ['settings.manage']],
    ['settings/email', 'Email (SMTP)', 'E-mail (SMTP)', ['settings.manage']],
    ['settings/backups', 'Backup & Restore', 'Sauvegarde & restauration', ['backups.manage']],
    ['r/currencies', 'Currencies', 'Devises', ['settings.manage']],
  ]],
];

export function TenantShell({ slug, children }: { slug: string; children: ReactNode }) {
  const router = useRouter();
  const { tr, locale } = useI18n();
  const [me, setMe] = useState<Me | null>(null);
  const [ctx, setCtx] = useState<TenantCtx | null>(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);

  useEffect(() => {
    Promise.all([api<Me>('/auth/me'), api<TenantCtx>(`/t/${encodeURIComponent(slug)}/context`)])
      .then(([m, c]) => { setMe(m); setCtx(c); localStorage.setItem('sbg.tenant', slug); }) // login screen shows this tenant's logo
      .catch((e) => (e instanceof ApiError && e.status === 401 ? router.replace(`/login?tenant=${encodeURIComponent(slug)}`) : setError(e.message)));
  }, [slug, router, n]);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    router.replace(`/login?tenant=${encodeURIComponent(slug)}`); // next sign-in returns to this company
  }

  if (error) return <main className="center-page"><div className="card"><p className="error">{error}</p><Link href="/select-tenant">{tr('Back', 'Retour')}</Link></div></main>;
  if (!me || !ctx) return <main className="center-page"><p className="muted">{tr('Loading…', 'Chargement…')}</p></main>;
  setDateConfig(ctx.dates); // before any child renders a date

  const can = (...p: string[]) => p.some((x) => ctx.permissions.includes(x));
  const href = (p: string) => `/${slug}/${p}`;
  const value: Value = { ctx, me, slug, base: `/t/${encodeURIComponent(slug)}`, href, can, reload: () => setN((x) => x + 1) };
  const groups: NavGroup[] = NAV.map(([key, en, fr, icon, items]) => ({
    key, icon, label: locale === 'fr' ? fr : en,
    items: items.filter(([, , , perms]) => !perms || can(...perms)).map(([p, ien, ifr]) => ({ href: href(p), label: locale === 'fr' ? ifr : ien })),
  })).filter((g) => g.items.length);

  return (
    <Ctx.Provider value={value}>
      <AppFrame
        subtitle={ctx.company?.legalName ?? ctx.tenant.name}
        breadcrumb={`${(ctx.company?.displayName ?? ctx.tenant.name).toUpperCase()} / ${tr('ALL BRANCHES', 'TOUTES AGENCES')}`}
        groups={groups}
        user={{ name: ctx.user.name, role: ctx.user.roles[0] ?? tr('Member', 'Membre'), avatar: me.user.avatarData }}
        profileHref={href('profile')}
        onLogout={logout}
        extraTop={<>
          <NotificationBell base={value.base} href={href} />
          {me.tenants.length > 1 && <Link className="top-link" href="/select-tenant">{tr('Switch company', 'Changer de société')}</Link>}
          {me.isPlatformAdmin && <Link className="top-link" href="/platform/tenants">Platform</Link>}
        </>}
      >
        {children}
      </AppFrame>
    </Ctx.Provider>
  );
}

/** Maps a ledger/report source to the page that shows it (drill-down). */
export function sourceHref(href: (p: string) => string, s: { type?: string; id?: string; entryId?: string } | undefined) {
  if (!s) return null;
  switch (s.type) {
    case 'INVOICE': return href(`docs/invoices/${s.id}`);
    case 'PURCHASE': return href(`docs/purchases/${s.id}`);
    case 'DELIVERY': return href(`deliveries/${s.id}`);
    case 'VISIT': return href(`visits?id=${s.id}`);
    case 'PAYMENT': case 'PAYMENT_APPLY': return href(`payments/${s.id}`);
    case 'EXPENSE': return href(`expenses?id=${s.id}`);
    case 'RECURRING': return href('recurring?tab=history');
    case 'SALARY_ADVANCE': return href('payroll/advances');
    case 'PAYROLL': case 'PAYROLL_PAYMENT': return href(`payroll/${s.id}`);
    default: return s.entryId ? href(`journals?id=${s.entryId}`) : null;
  }
}
