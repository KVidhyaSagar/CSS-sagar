import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Lyca Search Intelligence | UK Domain Comparison',
  description: 'Compare Lyca Mobile organic keyword rankings against UK mobile network competitors, identify keyword gaps and track new pages.'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
