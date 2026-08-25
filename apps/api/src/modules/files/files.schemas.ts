import { z } from 'zod';

/**
 * Route parameter schemas.
 *
 * Validating the id shape before it reaches the database is not only about
 * input hygiene: a malformed UUID makes Prisma raise a driver-level error,
 * which would surface as a 500 for what is plainly a client mistake.
 */
export const fileIdParamsSchema = z.object({
  fileId: z.string().uuid('Not a valid file id'),
});

export type FileIdParams = z.infer<typeof fileIdParamsSchema>;
