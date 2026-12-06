import type { Metadata } from 'next';

import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import '@fontsource/barlow-condensed/900.css';
import '@fontsource/dm-mono/300.css';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';

import { BenderParentNav } from '@/src/components/navigation/BenderParentNav';

import './globals.css';
import '../public/cockpit-v2.css';
import './bender-shell.css';

export const metadata: Metadata = {
  title: process.env.NEXT_PUBLIC_RESEARCHBETS_BASE_PATH === '/research-bets'
    ? 'Bender | Sports' : 'ResearchBets | Build. Check. Improve.',
  description: 'Anonymous-first AI sports betting research platform.'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><BenderParentNav />{children}</body>
    </html>
  );
}
