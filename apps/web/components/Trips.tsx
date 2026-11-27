/** Shared labels for out-of-office trips (mobile card + manager page). */
export const TRIP_PURPOSES: [code: string, en: string, fr: string, icon: string][] = [
  ['PURCHASE', 'Buying materials', 'Achat de matériel', '🛒'],
  ['PROSPECTING', 'Prospecting new clients', 'Prospection de clients', '🤝'],
  ['SITE_SURVEY', 'Site survey (future project)', 'Visite de site (projet futur)', '📐'],
  ['DELIVERY', 'Delivery / pick-up', 'Livraison / enlèvement', '📦'],
  ['ADMIN', 'Admin errand (bank, office…)', 'Course administrative (banque, bureau…)', '🏛'],
  ['OTHER', 'Other', 'Autre', '•'],
];

export function tripPurpose(code: string, locale: string) {
  const p = TRIP_PURPOSES.find((x) => x[0] === code);
  return p ? `${p[3]} ${locale === 'fr' ? p[2] : p[1]}` : code;
}

export const mapLink = (lat: unknown, lng: unknown) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
