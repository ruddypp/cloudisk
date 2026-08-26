import { cx } from '@/lib/cx';

/**
 * Line glyphs, drawn bare.
 *
 * None of these is ever wrapped in a tinted square or a rounded card. A glyph
 * in a box reads as a button whether or not it is one, and a grid of boxed
 * glyphs turns a file list into a control panel. These sit directly on whatever
 * surface is behind them and carry their meaning from shape alone.
 *
 * All share one geometry — 24-unit box, 1.6 stroke, round caps — so a row of
 * mixed glyphs has a single optical weight.
 */

type GlyphProps = {
  className?: string;
};

function Glyph({
  className,
  children,
  fill = false,
}: GlyphProps & { children: React.ReactNode; fill?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className={cx('shrink-0', className)}
      fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'}
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

export function SearchIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </Glyph>
  );
}

export function UploadIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5" />
      <path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16" />
    </Glyph>
  );
}

export function DownloadIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M12 4v12m0 0-4.5-4.5M12 16l4.5-4.5" />
      <path d="M4 16v2.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V16" />
    </Glyph>
  );
}

export function TrashIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M4 6.5h16M10 6.5V4.5h4v2M6.5 6.5l.8 12A1.5 1.5 0 0 0 8.8 20h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12" />
    </Glyph>
  );
}

export function LinkIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M10.5 13.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1.5 1.5" />
      <path d="M13.5 10.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1.5-1.5" />
    </Glyph>
  );
}

export function PencilIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z" />
      <path d="M14.5 6.5 17.5 9.5" />
    </Glyph>
  );
}

export function GridIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </Glyph>
  );
}

export function ListIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M4 6.5h16M4 12h16M4 17.5h16" />
    </Glyph>
  );
}

export function CheckIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="m5 12.5 4.5 4.5L19 7" />
    </Glyph>
  );
}

export function CloseIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="m6 6 12 12M18 6 6 18" />
    </Glyph>
  );
}

/* ---- file kinds ---------------------------------------------------------- */

export function ImageFileIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4.5 17 4.2-4.2a1.5 1.5 0 0 1 2.1 0L15 16.5m0 0 1.7-1.7a1.5 1.5 0 0 1 2.1 0l1.2 1.2" />
    </Glyph>
  );
}

export function DocumentFileIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M6 3.5h7.5L18.5 8.5V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5Z" />
      <path d="M13.5 3.5v5h5" />
      <path d="M8 13h7M8 16.5h5" />
    </Glyph>
  );
}

export function SheetFileIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 9.5h16M4 15h16M10.5 9.5V20" />
    </Glyph>
  );
}

export function ArchiveFileIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M12 4v4M12 10v2M12 14v2" />
    </Glyph>
  );
}

export function AudioFileIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M9 17.5V6l10-2v11.5" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="16.5" cy="15.5" r="2.5" />
    </Glyph>
  );
}

export function VideoFileIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <rect x="3.5" y="6" width="12" height="12" rx="2" />
      <path d="m15.5 11 5-3v8l-5-3z" />
    </Glyph>
  );
}

export function TextFileIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M6 3.5h12A1.5 1.5 0 0 1 19.5 5v14a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5Z" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </Glyph>
  );
}

export function GenericFileIcon({ className }: GlyphProps) {
  return (
    <Glyph className={className}>
      <path d="M6 3.5h7.5L18.5 8.5V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5Z" />
      <path d="M13.5 3.5v5h5" />
    </Glyph>
  );
}

/** Picks the glyph for a content type. Falls back rather than throwing. */
export function fileGlyphFor(contentType: string): (props: GlyphProps) => React.JSX.Element {
  if (contentType.startsWith('image/')) return ImageFileIcon;
  if (contentType.startsWith('audio/')) return AudioFileIcon;
  if (contentType.startsWith('video/')) return VideoFileIcon;

  if (/spreadsheet|excel|csv/.test(contentType)) return SheetFileIcon;
  if (/zip|tar|gzip|compressed|rar/.test(contentType)) return ArchiveFileIcon;
  if (/pdf|word|document|presentation|rtf|opendocument/.test(contentType)) return DocumentFileIcon;
  if (contentType.startsWith('text/') || /json|xml/.test(contentType)) return TextFileIcon;

  return GenericFileIcon;
}
