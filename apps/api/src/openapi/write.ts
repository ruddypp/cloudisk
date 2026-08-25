import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildOpenApiDocument } from './document.js';

/**
 * Writes `docs/openapi.json` so the specification is reviewable in the
 * repository and diffable in a pull request, rather than only existing at
 * runtime behind a booted server.
 */
const outputPath = resolve(process.cwd(), '../../docs/openapi.json');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`, 'utf8');

process.stdout.write(`OpenAPI document written to ${outputPath}\n`);
