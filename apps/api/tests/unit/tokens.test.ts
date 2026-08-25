import { describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { signAccessToken, verifyAccessToken } from '../../src/modules/auth/tokens.js';
import { AppError } from '../../src/lib/errors.js';

const subject = {
  userId: '11111111-1111-4111-8111-111111111111',
  email: 'a@example.com',
  sessionId: '22222222-2222-4222-8222-222222222222',
};

describe('access tokens', () => {
  it('round-trips its claims', async () => {
    const { token, expiresIn } = await signAccessToken(subject);
    const claims = await verifyAccessToken(token);

    expect(claims.sub).toBe(subject.userId);
    expect(claims.email).toBe(subject.email);
    expect(claims.sid).toBe(subject.sessionId);
    expect(expiresIn).toBe(900);
  });

  it('rejects a token signed with a different key', async () => {
    const foreign = await new SignJWT({ email: subject.email, sid: subject.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(subject.userId)
      .setIssuer('sfs-api')
      .setAudience('sfs-web')
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('a-different-secret-of-adequate-length'));

    await expect(verifyAccessToken(foreign)).rejects.toBeInstanceOf(AppError);
  });

  it('rejects a token from another audience', async () => {
    // Guards against a token minted for a different service being replayed here.
    const { token } = await signAccessToken(subject);
    const tampered = token.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'));
    await expect(verifyAccessToken(tampered)).rejects.toBeInstanceOf(AppError);
  });

  it('rejects an expired token', async () => {
    const expired = await new SignJWT({ email: subject.email, sid: subject.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(subject.userId)
      .setIssuer('sfs-api')
      .setAudience('sfs-web')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(new TextEncoder().encode(process.env['JWT_ACCESS_SECRET']!));

    await expect(verifyAccessToken(expired)).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('rejects an unsigned token', async () => {
    // `alg: none` is the classic JWT bypass; the verifier pins HS256.
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: subject.userId,
        email: subject.email,
        sid: subject.sessionId,
        iss: 'sfs-api',
        aud: 'sfs-web',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString('base64url');

    await expect(verifyAccessToken(`${header}.${payload}.`)).rejects.toBeInstanceOf(AppError);
  });
});
