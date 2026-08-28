import { z } from 'zod';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULES,
  VERIFICATION_CODE_LENGTH,
} from './constants';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Enter your email address')
  .max(254, 'That email address is too long') // RFC 5321 maximum path length
  .email('Must be a valid email address');

/**
 * Length is the property that actually resists offline cracking; the character
 * classes stop the weakest inputs.
 *
 * The rules are read from `PASSWORD_RULES` rather than written out again, so
 * the checklist the sign-up form ticks off and the check the API performs can
 * never drift apart — there is only one list.
 */
export const passwordSchema: z.ZodType<string> = PASSWORD_RULES.filter(
  (rule) => rule.id !== 'length',
).reduce<z.ZodType<string>>(
  (schema, rule) => schema.refine((value) => rule.test.test(value), rule.label),
  z
    .string()
    .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
    .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
);

export const displayNameSchema = z.string().trim().min(1).max(80);

export const registerRequestSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema.optional(),
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

/**
 * What the sign-up form validates, which is the request plus the retyped
 * password.
 *
 * The confirmation never reaches the API: it protects against a typo in a
 * masked field, and the server has nothing to compare it against. Keeping it
 * here rather than in the component means the rule is stated once, next to the
 * request it guards.
 */
export const registerFormSchema = registerRequestSchema
  .extend({ confirmPassword: z.string() })
  .refine((value) => value.password === value.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Both passwords must match',
  });
export type RegisterForm = z.infer<typeof registerFormSchema>;

/** A six-digit code, typed by a human reading it out of an email. */
export const verificationCodeSchema = z
  .string()
  .trim()
  // Spaces and dashes are what people type when a code is displayed in groups.
  .transform((value) => value.replace(/[\s-]/g, ''))
  .pipe(
    z
      .string()
      .length(VERIFICATION_CODE_LENGTH, `The code is ${VERIFICATION_CODE_LENGTH} digits`)
      .regex(/^[0-9]+$/, 'The code is digits only'),
  );

export const verifyEmailRequestSchema = z.object({
  email: emailSchema,
  code: verificationCodeSchema,
});
export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;

export const resendVerificationRequestSchema = z.object({ email: emailSchema });
export type ResendVerificationRequest = z.infer<typeof resendVerificationRequestSchema>;

/**
 * The answer to registering: an account exists, but no session does yet.
 *
 * Registration deliberately stops short of signing anyone in. Until the code in
 * the inbox comes back, the only thing proven is that someone typed an address.
 */
export interface PendingVerificationResponse {
  email: string;
  /** Seconds the code remains valid. */
  expiresIn: number;
  /** Seconds before another code may be requested. */
  resendAfter: number;
  /**
   * Present only when the server is running without a mail provider configured,
   * so a reviewer can complete the flow locally. Never populated in production.
   */
  devCode?: string;
}

export const loginRequestSchema = z.object({
  email: emailSchema,
  // Deliberately not `passwordSchema`: tightening rules later must not lock
  // existing users out of their own accounts.
  //
  // The message is written out because this one is read by a person. Zod's
  // default — "String must contain at least 1 character(s)" — was appearing
  // under the password field of the sign-in form, which is the first thing a
  // new visitor sees go wrong.
  password: z
    .string()
    .min(1, 'Enter your password')
    .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export interface PublicUser {
  id: string;
  email: string;
  displayName: string | null;
  /** Short-lived URL for the avatar image. Null when none has been set. */
  avatarUrl: string | null;
  emailVerified: boolean;
  preferences: UserPreferences;
  createdAt: string;
}

/** Choices that change how the dashboard opens, not what it is allowed to do. */
export interface UserPreferences {
  defaultVisibility: 'PRIVATE' | 'PUBLIC';
  defaultView: 'grid' | 'list';
}

export interface AuthSessionResponse {
  user: PublicUser;
  /** Short-lived bearer token. The refresh token travels in an httpOnly cookie. */
  accessToken: string;
  /** Seconds until `accessToken` expires. */
  expiresIn: number;
}

export interface StorageUsage {
  usedBytes: number;
  quotaBytes: number;
  fileCount: number;
}

export interface CurrentUserResponse {
  user: PublicUser;
  storage: StorageUsage;
}

/** Which ways in the server offers. Asked for at runtime, not built in. */
export interface AuthProvidersResponse {
  google: boolean;
}
