import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/modules/auth/password.js';

/**
 * Creates a demo account so the application can be signed into immediately
 * after setup, without a reviewer first having to register.
 *
 * Idempotent, and refuses to run against a production database — a seed that
 * writes a known password into a live system is a backdoor, not a convenience.
 */

const prisma = new PrismaClient();

const DEMO_EMAIL = 'demo@example.com';
const DEMO_PASSWORD = 'demo-password-123';

async function main(): Promise<void> {
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('Refusing to seed a production database');
  }

  const user = await prisma.user.upsert({
    where: { email: DEMO_EMAIL },
    update: {},
    create: {
      email: DEMO_EMAIL,
      passwordHash: await hashPassword(DEMO_PASSWORD),
      displayName: 'Demo User',
    },
  });

  process.stdout.write(
    `Seeded demo account\n  email:    ${user.email}\n  password: ${DEMO_PASSWORD}\n`,
  );
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`Seed failed: ${String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
