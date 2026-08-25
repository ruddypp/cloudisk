import type { Metadata, Viewport } from 'next';
import { Archivo, IBM_Plex_Mono } from 'next/font/google';
import { AuthProvider } from '@/lib/auth-context';
import './globals.css';

/**
 * Two faces, each with a job.
 *
 * Archivo carries anything a person wrote. IBM Plex Mono carries anything the
 * server measured — sizes, content types, checksums, share tokens, timestamps.
 * The distinction is the product's whole subject, so it is built into the type
 * system rather than explained in a caption.
 */
const archivo = Archivo({
  subsets: ['latin'],
  variable: '--font-archivo',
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
    default: 'Vault — secure file storage',
    template: '%s — Vault',
  },
  description:
    'Store files privately, share the ones you choose with a link, and revoke that link whenever you want.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f1f3f7' },
    { media: '(prefers-color-scheme: dark)', color: '#0c0f14' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${archivo.variable} ${plexMono.variable}`}>
      <body className="min-h-dvh antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
