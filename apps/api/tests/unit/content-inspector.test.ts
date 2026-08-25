import { describe, expect, it } from 'vitest';
import { inspectContent } from '../../src/modules/files/content-inspector.js';
import { PNG_BYTES, TEXT_BYTES, ZIP_BYTES } from '../helpers/fixtures.js';

describe('content inspection', () => {
  it('accepts bytes that match their declared type', async () => {
    await expect(inspectContent(PNG_BYTES, 'image/png')).resolves.toEqual({
      ok: true,
      contentType: 'image/png',
    });
  });

  it('rejects an archive declared as an image', async () => {
    const result = await inspectContent(ZIP_BYTES, 'image/png');
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ detectedType: 'application/zip' });
  });

  it('rejects an image declared as plain text', async () => {
    // The reverse direction matters too: a signatureless declaration must not
    // become a way to store anything at all.
    const result = await inspectContent(PNG_BYTES, 'text/plain');
    expect(result.ok).toBe(false);
  });

  it('accepts text, which has no signature to detect', async () => {
    await expect(inspectContent(TEXT_BYTES, 'text/plain')).resolves.toEqual({
      ok: true,
      contentType: 'text/plain',
    });
  });

  it('rejects binary smuggled in under a text content type', async () => {
    const binary = Buffer.from([0x00, 0x01, 0x02, 0x00, 0xff]);
    const result = await inspectContent(binary, 'text/plain');
    expect(result.ok).toBe(false);
  });

  it('treats office documents and their ZIP container as the same thing', async () => {
    // A .docx is a ZIP; which of the two a detector reports depends on how much
    // of the archive landed in the inspected prefix.
    const result = await inspectContent(
      ZIP_BYTES,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(result.ok).toBe(true);
  });

  it('rejects an empty object', async () => {
    const result = await inspectContent(Buffer.alloc(0), 'text/plain');
    expect(result.ok).toBe(false);
  });

  it('rejects a recognised type that is not on the allowlist', async () => {
    // ELF executable header.
    const elf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.alloc(100)]);
    const result = await inspectContent(elf, 'application/zip');
    expect(result.ok).toBe(false);
  });
});
