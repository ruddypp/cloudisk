import { cx } from '@/lib/cx';

/**
 * The mark, drawn inline rather than loaded.
 *
 * It appears in the top bar of every screen and above every sign-in form, so it
 * has to be there on first paint — an <img> would arrive a request later and
 * shift the layout under someone who is already reading. The same drawing lives
 * in `public/assets/` for anywhere outside this app that needs a file, and in
 * `app/icon.svg` as the tab icon.
 *
 * Solid shapes, one accent, no gradients: the reason it survives at 16px.
 */
export function CloudiskMark({
  className,
  ...rest
}: { className?: string } & React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      className={cx('shrink-0', className)}
      {...rest}
    >
      {/* The cloud: overlapping primitives, so the silhouette stays smooth. */}
      <g className="fill-ink">
        <circle cx="20" cy="17" r="8.5" />
        <circle cx="31" cy="20" r="7" />
        <circle cx="13.5" cy="22.5" r="6.5" />
        <rect x="13.5" y="18" width="18" height="10" rx="5" />
        <circle cx="35" cy="37" r="19" />
      </g>
      <circle cx="35" cy="37" r="9.5" className="fill-surface" />
      <circle cx="35" cy="37" r="4" className="fill-ink" />
      {/* One quadrant of the ring, and the only warm thing in the mark. */}
      <path d="M35 18a19 19 0 0 1 19 19h-9.5A9.5 9.5 0 0 0 35 27.5Z" className="fill-honey" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <div className={cx('flex shrink-0 items-center gap-2', className)}>
      <CloudiskMark className="size-6" />
      <span className="text-[15px] font-bold tracking-tight text-ink">Cloudisk</span>
    </div>
  );
}
