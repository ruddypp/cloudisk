'use client';

import { useState } from 'react';
import { previewKindOf } from '@sfs/contracts';
import { usePreview } from '@/lib/use-preview';
import { fileGlyphFor } from '@/components/icons';
import { cx } from '@/components/ui/primitives';

/**
 * What a file looks like before you open it.
 *
 * An image shows itself. Everything else shows a bare glyph on the tile's own
 * surface — no tinted square, no rounded badge behind it. A boxed glyph reads
 * as a button, and a grid of them stops reading as a set of files.
 *
 * A tile also names the format under the glyph. Without it every non-image is
 * the same grey outline, and the only way to tell a spreadsheet from an archive
 * is to read the end of a filename that the tile has already truncated.
 *
 * The image is rendered through <img>, never through a background or an iframe.
 * A browser decoding an <img> produces pixels and nothing else, whatever the
 * bytes turn out to be, which is what makes inline delivery safe here at all.
 */

interface FileThumbnailProps {
  fileId: string;
  filename: string;
  contentType: string;
  size?: 'tile' | 'row';
  className?: string;
}

export function FileThumbnail({
  fileId,
  filename,
  contentType,
  size = 'tile',
  className,
}: FileThumbnailProps) {
  /*
    Only images. Videos and PDFs can be shown inline in the viewer, but a
    thumbnail is an <img>, and pointing one at a PDF produces a broken picture
    rather than a first page.
  */
  const isImage = previewKindOf(contentType) === 'image';
  const preview = usePreview(fileId, isImage ? contentType : 'application/octet-stream');
  const [failed, setFailed] = useState(false);
  const Glyph = fileGlyphFor(contentType);

  const showImage = preview.status === 'ready' && !failed;

  /*
    The extension, not the MIME type: `application/vnd.openxmlformats-
    officedocument.spreadsheetml.sheet` is true and useless, `XLSX` is what the
    person recognises. Anything long enough to be a word rather than a format
    is dropped instead of truncated into nonsense.
  */
  const extension = filename.includes('.') ? (filename.split('.').pop() ?? '') : '';
  const label = extension.length > 0 && extension.length <= 4 ? extension.toUpperCase() : '';

  // The tinted area exists to hold a picture. When there is no picture there is
  // nothing to hold, and a glyph floating on a grey panel reads as a button in
  // a box rather than as the file it stands for.
  const tinted = showImage || preview.status === 'loading';

  return (
    <div
      className={cx(
        'relative flex items-center justify-center overflow-hidden',
        tinted ? 'bg-sunken' : 'bg-transparent',
        size === 'tile' ? 'aspect-[4/3] w-full' : 'size-10',
        className,
      )}
    >
      {showImage ? (
        // The source is a short-lived signed URL on the storage origin, which
        // next/image can neither optimise nor cache — and must not, since it
        // expires in a minute.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={preview.url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        <div
          className={cx(
            'flex flex-col items-center gap-1.5 text-faint',
            preview.status === 'loading' && 'animate-pulse',
          )}
        >
          <Glyph className={size === 'tile' ? 'size-10' : 'size-5'} />
          {size === 'tile' && label && preview.status !== 'loading' ? (
            <span className="text-[11px] font-semibold tracking-wide">{label}</span>
          ) : null}
        </div>
      )}

      <span className="sr-only">{filename}</span>
    </div>
  );
}
