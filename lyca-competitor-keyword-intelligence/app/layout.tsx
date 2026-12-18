import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Lyca Competitor Keyword Intelligence',
  description: 'Website crawling and on-page keyword research dashboard'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
