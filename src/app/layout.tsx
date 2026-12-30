import { Suspense } from 'react';
import type { Metadata, Viewport } from 'next';
import { Alata, Instrument_Sans, Source_Code_Pro } from 'next/font/google';
import { OSProvider } from '@/components/OSProvider';
import { OSServerBootstrap } from '@/components/OSServerBootstrap';
import './globals.css';

const alata = Alata({
  weight: '400',
  variable: '--font-alata',
  subsets: ['latin'],
});

const instrumentSans = Instrument_Sans({
  weight: ['400', '500', '600'],
  variable: '--font-instrument-sans',
  subsets: ['latin'],
});

const sourceCodePro = Source_Code_Pro({
  weight: ['400', '500', '600'],
  variable: '--font-source-code-pro',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: {
    default: 'MalexOS',
    template: '%s · MalexOS',
  },
  description:
    'Private Monochrome Obsidian personal operating system unifying real WHOOP physiology, workouts, study sessions, hydration, and daily journaling.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'MalexOS',
  },
};

export const viewport: Viewport = {
  colorScheme: 'dark',
  themeColor: '#0E0E0E',
  viewportFit: 'cover',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      className={`dark ${alata.variable} ${instrumentSans.variable} ${sourceCodePro.variable} h-full antialiased`}
    >
      <body className="min-h-dvh flex flex-col bg-background text-on-surface">
        <OSProvider>
          <Suspense fallback={null}>
            <OSServerBootstrap />
          </Suspense>
          {children}
        </OSProvider>
      </body>
    </html>
  );
}
