import { describe, expect, it } from 'vitest';
import {
  ALLOWED_FILE_EXTENSIONS,
  BLOCKED_FILE_EXTENSIONS,
  createUploadRequestSchema,
  extensionSegmentsOf,
  filenameSchema,
} from '@sfs/contracts';

/**
 * The filename rules, checked against the bypasses the OWASP File Upload and
 * Input Validation cheat sheets name explicitly.
 *
 * Storage keys are generated from UUIDs, so none of these could reach a path
 * even if it were accepted. They are refused anyway: the cheat sheets ask for
 * defence in depth, and the name is still written into a download header and
 * onto other people's disks.
 */

describe('extension bypasses named by OWASP', () => {
  it('rejects a double extension that ends in an allowed one', () => {
    // The first bypass the cheat sheet lists. A check that reads only the last
    // extension waves this through.
    expect(filenameSchema.safeParse('shell.php.jpg').success).toBe(false);
  });

  it.each([
    'invoice.asp.pdf',
    'photo.jsp.png',
    'notes.cgi.txt',
    'archive.phtml.zip',
    'report.htaccess.pdf',
  ])('rejects %s', (filename) => {
    expect(filenameSchema.safeParse(filename).success).toBe(false);
  });

  it('inspects every segment, not only the last', () => {
    expect(extensionSegmentsOf('shell.php.jpg')).toEqual(['php', 'jpg']);
    expect(extensionSegmentsOf('plain.txt')).toEqual(['txt']);
  });

  it('rejects a null byte used to truncate the name', () => {
    expect(filenameSchema.safeParse('evil.php\u0000.png').success).toBe(false);
  });
});

describe('the extension allowlist', () => {
  it('refuses a file with no extension at all', () => {
    // An allowlist cannot admit what it has no way to identify.
    expect(filenameSchema.safeParse('README').success).toBe(false);
  });

  it.each(['style.css', 'movie.swf', 'page.rhtml', 'index.shtml', 'vector.svg'])(
    'refuses %s, which the Input Validation cheat sheet names',
    (filename) => {
      expect(filenameSchema.safeParse(filename).success).toBe(false);
    },
  );

  it.each(['report.pdf', 'holiday.jpg', 'notes.md', 'data.csv', 'clip.mp4'])(
    'admits %s',
    (filename) => {
      expect(filenameSchema.safeParse(filename).success).toBe(true);
    },
  );

  it('shares no extension with the blocked list', () => {
    // The two lists are maintained by hand, and an extension that appeared on
    // both would make the allowlist quietly contradict the denylist.
    const overlap = ALLOWED_FILE_EXTENSIONS.filter((extension) =>
      (BLOCKED_FILE_EXTENSIONS as readonly string[]).includes(extension),
    );
    expect(overlap).toEqual([]);
  });
});

describe('names that are hostile to a filesystem or a shell', () => {
  it.each([
    ['.hidden.png', 'a leading period makes it a hidden file'],
    ['-rf.png', 'a leading hyphen reads as a flag to a shell tool'],
    ['..\\escape.png', 'consecutive periods are traversal'],
    ['photo..png', 'consecutive periods anywhere'],
    ['trailing.png.', 'a trailing period cannot be written on Windows'],
    ['dir/photo.png', 'a path separator'],
    ['dir\\photo.png', 'a backslash separator'],
  ])('rejects %j — %s', (filename) => {
    expect(filenameSchema.safeParse(filename).success).toBe(false);
  });

  it.each(['CON.png', 'nul.txt', 'com1.pdf', 'LPT9.jpg'])(
    'rejects the reserved device name %s',
    (filename) => {
      expect(filenameSchema.safeParse(filename).success).toBe(false);
    },
  );

  it.each(['crossdomain.xml', 'clientaccesspolicy.xml', 'web.config', '.htaccess'])(
    'rejects the reserved filename %s',
    (filename) => {
      expect(filenameSchema.safeParse(filename).success).toBe(false);
    },
  );

  it('trims surrounding whitespace rather than refusing it', () => {
    // A leading space is a copy-paste accident far more often than an attack,
    // and trimming removes the hazard the cheat sheet warns about.
    const result = filenameSchema.safeParse('  holiday photo.jpg  ');
    expect(result.success).toBe(true);
    expect(result.success && result.data).toBe('holiday photo.jpg');
  });
});

describe('the extension and the declared type must agree', () => {
  it('rejects a PDF declared as an image', () => {
    const result = createUploadRequestSchema.safeParse({
      filename: 'report.pdf',
      contentType: 'image/png',
      size: 1024,
    });
    expect(result.success).toBe(false);
  });

  it('accepts either extension a type allows', () => {
    for (const filename of ['holiday.jpg', 'holiday.jpeg']) {
      const result = createUploadRequestSchema.safeParse({
        filename,
        contentType: 'image/jpeg',
        size: 1024,
      });
      expect(result.success).toBe(true);
    }
  });

  it('names the extensions it expected, so the message is actionable', () => {
    const result = createUploadRequestSchema.safeParse({
      filename: 'report.txt',
      contentType: 'application/pdf',
      size: 1024,
    });
    expect(result.success).toBe(false);
    expect(result.success === false && result.error.issues[0]?.message).toContain('.pdf');
  });
});
