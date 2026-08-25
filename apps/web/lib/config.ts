/**
 * Origins the browser and the Next.js server use to reach the API.
 *
 * They are separate because they genuinely differ in a container deployment:
 * the browser resolves a public hostname, while server-rendered pages resolve a
 * service name on an internal network.
 */

export const API_BASE_URL = (process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000').replace(
  /\/+$/,
  '',
);

export function serverApiBaseUrl(): string {
  return (process.env['API_INTERNAL_URL'] ?? API_BASE_URL).replace(/\/+$/, '');
}
