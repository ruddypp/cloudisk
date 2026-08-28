import { describe, expect, it } from 'vitest';
import {
  createUploadRequestSchema,
  filenameSchema,
  passwordSchema,
  registerFormSchema,
  registerRequestSchema,
  verificationCodeSchema,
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
  it.each([
    ['too short', 'Ab-1cde'],
    ['no uppercase', 'lowercase-only-1'],
    ['no lowercase', 'UPPERCASE-ONLY-1'],
    ['no symbol', 'NoSymbolsHere1'],
  ])('rejects a password with %s', (_reason, password) => {
    expect(passwordSchema.safeParse(password).success).toBe(false);
  });

  it('names every rule a password breaks, not just the first', () => {
    // The sign-up form ticks the rules off as they are met, so it needs to be
    // told about all of them rather than one at a time.
    const result = passwordSchema.safeParse('aaaaaaaa');
    expect(result.success).toBe(false);
    if (result.success) return;

    const messages = result.error.issues.map((issue) => issue.message).join(' ');
    expect(messages).toContain('uppercase');
    expect(messages).toContain('symbol');
  });

  it('accepts a long passphrase', () => {
    expect(passwordSchema.safeParse('Correct horse battery staple!').success).toBe(true);
  });

  it('requires the retyped password to match', () => {
    const base = { email: 'rudy@example.com', password: 'A-sufficiently-long-1' };

    expect(registerFormSchema.safeParse({ ...base, confirmPassword: base.password }).success).toBe(
      true,
    );
    const mismatch = registerFormSchema.safeParse({ ...base, confirmPassword: 'something-else' });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) {
      // Reported against the field the person can fix, not against the first.
      expect(mismatch.error.issues[0]?.path).toEqual(['confirmPassword']);
    }
  });

  it('accepts a verification code typed with the spacing people read out', () => {
    expect(verificationCodeSchema.parse(' 123 456 ')).toBe('123456');
    expect(verificationCodeSchema.parse('123-456')).toBe('123456');
    expect(verificationCodeSchema.safeParse('12345').success).toBe(false);
    expect(verificationCodeSchema.safeParse('12345a').success).toBe(false);
  });

  it('normalises email case and surrounding whitespace', () => {
    const result = registerRequestSchema.parse({
      email: '  Rudy@Example.COM ',
      password: 'A-sufficiently-long-1',
    });
    // Normalising at the boundary is what lets a plain unique index enforce
    // one-account-per-address.
    expect(result.email).toBe('rudy@example.com');
  });
});
