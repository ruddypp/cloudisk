import type { Metadata, Viewport } from 'next';
import { Figtree, IBM_Plex_Mono } from 'next/font/google';
import { AuthProvider } from '@/lib/auth-context';
import './globals.css';

/**
 * One face for the interface, and a second for exactly one thing.
 *
 * Figtree carries everything a person reads: filenames, labels, buttons. It is
 * warm and slightly rounded, which suits a product about your own files rather
 * than about infrastructure.
 *
 * The mono face is reserved for the share link and nothing else. A share token
 * is a credential that people select, copy, and compare character by character
 * — the one string here where fixed widths and unambiguous glyphs are doing a
 * job rather than setting a mood.
 */
const figtree = Figtree({
  subsets: ['latin'],
  variable: '--font-figtree',
  display: 'swap',
});

const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-plex-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Cloudisk — your files, shared on your terms',
    template: '%s — Cloudisk',
  },
  description:
    'Store files privately, share the ones you choose with a link, and revoke that link whenever you want.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#fbf9f2',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${figtree.variable} ${plexMono.variable}`}>
      <body className="min-h-dvh antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
