import { GetBucketCorsCommand, PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../src/config/env.js';

/**
 * Sets the bucket's CORS policy to exactly the origins that may upload to it.
 *
 * `pnpm --filter @sfs/api storage:cors https://app.vercel.app [https://…]`
 * `pnpm --filter @sfs/api storage:cors --show`
 *
 * Uploads go from the browser straight to object storage, which means the
 * bucket — not the API — is the origin the browser is talking to, and the
 * bucket's own CORS policy decides whether that request is allowed. This is the
 * single most common reason a deployment that works locally fails in
 * production: MinIO in the compose file permits everything, and a real bucket
 * permits nothing until told otherwise.
 *
 * Origins are passed explicitly rather than read from CORS_ORIGINS. They are
 * usually the same list, but they answer different questions — one is who may
 * call the API, the other is who may write bytes into the bucket — and
 * conflating them means a change to one silently changes the other.
 */

const ALLOWED_ORIGIN = /^https?:\/\/[^/]+$/;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const client = new S3Client({
    region: env.S3_REGION,
    // See the note in `s3.provider.ts`: newer AWS SDKs attach checksum headers
    // that S3-compatible services do not all implement.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
  });

  if (args[0] === '--show') {
    const current = await client.send(new GetBucketCorsCommand({ Bucket: env.S3_BUCKET }));
    process.stdout.write(`${JSON.stringify(current.CORSRules ?? [], null, 2)}\n`);
    return;
  }

  const origins = args.filter((value) => value.length > 0);

  if (origins.length === 0) {
    process.stderr.write(
      'Usage: pnpm --filter @sfs/api storage:cors <origin> [origin...]\n' +
        '       pnpm --filter @sfs/api storage:cors --show\n',
    );
    process.exitCode = 1;
    return;
  }

  // A trailing slash or a path makes a rule that silently never matches, and
  // `*` would let any site on the internet upload with a stolen ticket.
  const invalid = origins.filter((origin) => !ALLOWED_ORIGIN.test(origin));
  if (invalid.length > 0) {
    process.stderr.write(
      `Not an origin: ${invalid.join(', ')}\n` +
        'An origin is scheme + host + optional port, with no trailing slash.\n',
    );
    process.exitCode = 1;
    return;
  }

  await client.send(
    new PutBucketCorsCommand({
      Bucket: env.S3_BUCKET,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: origins,
            // POST is the upload itself; GET and HEAD are the preview and
            // download URLs the browser follows afterwards.
            AllowedMethods: ['POST', 'GET', 'HEAD'],
            AllowedHeaders: ['*'],
            // The browser needs to read these back off the upload response to
            // confirm what was stored.
            ExposeHeaders: ['ETag', 'Location'],
            MaxAgeSeconds: 3000,
          },
        ],
      },
    }),
  );

  process.stdout.write(`CORS set on ${env.S3_BUCKET} for:\n${origins.map((o) => `  ${o}`).join('\n')}\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`\nFailed: ${message}\n\n`);

  if (/not implemented/i.test(message)) {
    /*
      MinIO does not implement the S3 bucket-CORS API at all; it takes its
      allowed origins from the server's own environment instead. Saying so here
      saves the next person from concluding their credentials are wrong.
    */
    process.stderr.write(
      'This storage service does not implement the S3 CORS API. MinIO is the\n' +
        'usual case: set MINIO_API_CORS_ALLOW_ORIGIN on the MinIO container\n' +
        'instead — the compose file already sets it to the local web origins.\n' +
        'Railway Buckets and Amazon S3 both support this command.\n',
    );
    process.exitCode = 1;
    return;
  }

  if (/does not exist/i.test(message)) {
    process.stderr.write('No CORS policy is set on this bucket yet.\n');
    process.exitCode = 1;
    return;
  }

  process.stderr.write(
    'Check that S3_BUCKET, S3_ENDPOINT and the credentials in this environment\n' +
      'point at the bucket you meant, and that the key may write bucket settings.\n',
  );
  process.exitCode = 1;
});
