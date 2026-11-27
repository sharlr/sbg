'use client';
import { useState } from 'react';
import { ResourcePage } from '@/components/ResourcePage';
import { useI18n } from '@/lib/i18n';

const TABS: [resource: string, en: string, fr: string, helpEn: string, helpFr: string][] = [
  ['legal-entities', 'Legal entities', 'Entités juridiques', 'The companies (legal persons) operating under this account.', 'Les sociétés (personnes morales) exploitées dans ce compte.'],
  ['branches', 'Branches', 'Agences', 'Offices and sites. Users can be limited to some branches.', 'Bureaux et sites. Les utilisateurs peuvent être limités à certaines agences.'],
  ['payment-accounts', 'Payment accounts', 'Comptes de paiement', 'Bank and cash accounts money is received into or paid from (part of the chart of accounts).', 'Comptes bancaires et caisses d’encaissement ou de paiement (inclus dans le plan comptable).'],
  ['payment-methods', 'Receipt channels', 'Canaux d’encaissement', 'How money is received (cash, cheque, transfer, Waafi, D-Money…) and the account it lands in by default.', 'Comment l’argent est reçu (espèces, chèque, virement, Waafi, D-Money…) et le compte utilisé par défaut.'],
];

export default function OrganisationPage() {
  const { tr, locale } = useI18n();
  const [tab, setTab] = useState(TABS[0][0]);
  const t = TABS.find((x) => x[0] === tab)!;
  return (
    <>
      <div className="page-head"><h1>{tr('Organisation', 'Organisation')}</h1></div>
      <div className="tabs" role="tablist">
        {TABS.map(([r, en, fr]) => (
          <button key={r} role="tab" aria-selected={tab === r} className={`tab ${tab === r ? 'on' : ''}`} onClick={() => setTab(r)}>{locale === 'fr' ? fr : en}</button>
        ))}
      </div>
      <p className="muted">{locale === 'fr' ? t[4] : t[3]}</p>
      <ResourcePage key={tab} resource={tab} embedded />
    </>
  );
}
