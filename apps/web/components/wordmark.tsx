import { cx } from '@/lib/cx';

/**
 * The mark: a vault door, with its handle as the one warm thing on it.
 *
 * It has to survive at 20px in a browser tab and a top bar, so it is two solid
 * shapes and no outlines. An earlier version drew an open-sided square, which
 * was a better idea and an unreadable drawing — at this size the opening simply
 * vanished and it read as a plain yellow block.
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <div className={cx('flex shrink-0 items-center gap-2', className)}>
      <span aria-hidden="true" className="relative block size-5 rounded-[7px] bg-ink">
        <span className="absolute right-[3.5px] top-1/2 h-[3px] w-[6px] -translate-y-1/2 rounded-full bg-honey" />
      </span>
      <span className="text-[15px] font-bold tracking-tight text-ink">Vault</span>
    </div>
  );
}
