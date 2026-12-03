import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import fr from './fr.json';

// English text is the key; fr.json translates it. Default English.
i18n.use(initReactI18next).init({
  resources: { en: { translation: {} }, fr: { translation: fr } },
  lng: 'en', fallbackLng: 'en', keySeparator: false, nsSeparator: false,
  interpolation: { escapeValue: false },
});

export default i18n;
