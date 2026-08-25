import { describe, expect, it } from 'vitest';
import {
  createUploadRequestSchema,
  filenameSchema,
  passwordSchema,
  registerRequestSchema,
} from '@sfs/contracts';

describe('filename validation', () => {
  it.each([
    ['../../etc/passwd', 'path traversal'],
    ['dir/file.txt', 'forward slash'],
    ['dir\\file.txt', 'backslash'],
    ['.', 'current directory'],
    ['..', 'parent directory'],
    ['bad\u0000.txt', 'NUL byte'],
    ['bad\r\n.txt', 'control characters'],
    ['payload.php', 'server-executable extension'],
    ['run.sh', 'shell script'],
    ['page.html', 'renderable HTML'],
    ['vector.svg', 'scriptable SVG'],
  ])('rejects %j (%s)', (filename) => {
    expect(filenameSchema.safeParse(filename).success).toBe(false);
  });

  it.each(['report.pdf', 'holiday photo.jpg', '笔记.txt', 'v1.2.3-notes.md'])(
    'accepts %s',
    (filename) => {
      expect(filenameSchema.safeParse(filename).success).toBe(true);
    },
  );

  it('rejects a name longer than the column can hold', () => {
    expect(filenameSchema.safeParse(`${'a'.repeat(256)}.txt`).success).toBe(false);
  });
});

describe('upload request validation', () => {
  it('rejects a content type outside the allowlist', () => {
    const result = createUploadRequestSchema.safeParse({
      filename: 'installer.zip',
      contentType: 'application/x-msdownload',
      size: 1024,
    });
    expect(result.success).toBe(false);
  });

  it('rejects an empty file', () => {
    const result = createUploadRequestSchema.safeParse({
      filename: 'empty.txt',
      contentType: 'text/plain',
      size: 0,
    });
    expect(result.success).toBe(false);
  });

  it('defaults new files to private', () => {
    const result = createUploadRequestSchema.parse({
      filename: 'notes.txt',
      contentType: 'text/plain',
      size: 10,
    });
    // Safe by default: a file becomes shareable only when its owner says so.
    expect(result.visibility).toBe('PRIVATE');
  });
});

describe('credential validation', () => {
  it.each(['short1', 'nodigitshere', '1234567890'])('rejects weak password %s', (password) => {
    expect(passwordSchema.safeParse(password).success).toBe(false);
  });

  it('accepts a long passphrase', () => {
    expect(passwordSchema.safeParse('correct horse battery staple 7').success).toBe(true);
  });

  it('normalises email case and surrounding whitespace', () => {
    const result = registerRequestSchema.parse({
      email: '  Rudy@Example.COM ',
      password: 'a-sufficiently-long-1',
    });
    // Normalising at the boundary is what lets a plain unique index enforce
    // one-account-per-address.
    expect(result.email).toBe('rudy@example.com');
  });
});
