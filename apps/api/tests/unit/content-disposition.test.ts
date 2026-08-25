import { describe, expect, it } from 'vitest';
import { buildAttachmentDisposition } from '../../src/lib/storage/content-disposition.js';

describe('Content-Disposition construction', () => {
  it('always marks the response as an attachment', () => {
    // Inline rendering of a stored file is how uploads become stored XSS.
    expect(buildAttachmentDisposition('report.pdf')).toMatch(/^attachment;/);
  });

  it('carries a plain filename unchanged', () => {
    expect(buildAttachmentDisposition('report.pdf')).toContain('filename="report.pdf"');
  });

  it('neutralises quotes that would terminate the header value early', () => {
    const header = buildAttachmentDisposition('evil".pdf');
    const ascii = /filename="([^"]*)"/.exec(header)?.[1];
    expect(ascii).not.toContain('"');
  });

  it('strips CR and LF so the header cannot be split', () => {
    // Without this, a filename could inject an entire extra response header.
    const header = buildAttachmentDisposition('a\r\nX-Injected: yes.pdf');
    expect(header).not.toMatch(/[\r\n]/);
  });

  it('preserves a non-ASCII name through the RFC 5987 parameter', () => {
    const header = buildAttachmentDisposition('笔记.txt');
    expect(header).toContain("filename*=UTF-8''");
    expect(header).toContain(encodeURIComponent('笔记'));
    // The ASCII fallback stays present for clients that ignore `filename*`.
    expect(header).toMatch(/filename="[ -~]*"/);
  });

  it('falls back to a usable name when nothing ASCII survives', () => {
    const header = buildAttachmentDisposition('日本語');
    expect(header).toMatch(/filename="[^"]+"/);
  });
});
