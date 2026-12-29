import './globals.css';
import 'leaflet/dist/leaflet.css';
import AppShell from '@/components/AppShell';

export const metadata = {
  title: 'PBD Construction ERP',
  description: 'PBD Construction — site management (Tapovan, Uttarakhand)',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icons/icon-192.png', apple: '/icons/icon-192.png' },
  appleWebApp: { capable: true, title: 'PBD ERP', statusBarStyle: 'default' },
};
export const viewport = { width: 'device-width', initialScale: 1, themeColor: '#23384d' };

export default function RootLayout({ children }) {
  return (
    <html lang="hi">
      <body><AppShell>{children}</AppShell></body>
    </html>
  );
}
