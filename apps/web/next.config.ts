import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  // `@sfs/contracts` ships TypeScript source rather than a build artefact, so
  // the same validation rules run in the browser and on the server with no
  // build-ordering step between the two packages.
  transpilePackages: ['@sfs/contracts'],
  poweredByHeader: false,
  // Emits a self-contained server with only the traced dependencies, which is
  // what the production Dockerfile ships.
  output: 'standalone',

  /**
   * Pins the workspace root. Next infers it from the nearest lockfile, and in a
   * pnpm workspace that guess can land outside the repository, which produces
   * wrong build traces for a standalone deployment.
   */
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          /**
           * No part of this app is meant to be embedded by anyone else, and a
           * share page least of all — framed into a look-alike, its Download
           * button becomes a clickjacking target.
           *
           * `SAMEORIGIN` in development so the app can be framed by itself for
           * responsive checks; cross-site framing is refused in both modes.
           */
          {
            key: 'X-Frame-Options',
            value: process.env.NODE_ENV === 'production' ? 'DENY' : 'SAMEORIGIN',
          },
        ],
      },
    ];
  },
};

export default config;
