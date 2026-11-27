import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { I18nProvider } from '@/lib/i18n';
import './globals.css';

export const metadata: Metadata = { title: 'Super Business Gestion', manifest: '/manifest.webmanifest' };
export const viewport: Viewport = { themeColor: '#1e3a8a', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: "try{var d=document.documentElement;d.dataset.theme=localStorage.getItem('sbg.theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');d.dataset.sidebar=localStorage.getItem('sbg.sidebar')||'gold'}catch(e){}" }} /></head>
      <body>
        <I18nProvider>{children}</I18nProvider>
        <script dangerouslySetInnerHTML={{ __html: "if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js'))" }} />
      </body>
    </html>
  );
}
