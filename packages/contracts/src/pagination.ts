import { z } from 'zod';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from './constants.js';

/**
 * Cursor pagination rather than offset pagination.
 *
 * Offsets get slower as the table grows and silently skip or repeat rows when
 * items are inserted between requests — both of which matter for a list the
 * user is actively adding to.
 */
export const paginationQuerySchema = z.object({
  cursor: z.string().min(1).max(255).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export interface Page<T> {
  items: T[];
  pageInfo: {
    /** Pass back as `cursor` to fetch the next page. Null when exhausted. */
    nextCursor: string | null;
    hasNextPage: boolean;
  };
}
