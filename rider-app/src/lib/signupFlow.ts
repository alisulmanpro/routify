// The rules of the sign-up screens that need no phone to check: which step comes next, and what to say about the fields.

export type SignupStep = 'details' | 'code' | 'password';

export const CODE_LENGTH = 6;
/** How long the rider waits before asking for another code. */
export const RESEND_SECONDS = 60;

/** The answer of POST /auth/register/start. */
export type SignupStartResult = { verificationRequired: boolean; sent?: boolean; expiresInMinutes?: number };

/** After name + email: the code page when the server emailed a code, straight to the password when it needs none. */
export function stepAfterDetails(result: SignupStartResult): SignupStep {
  return result.verificationRequired ? 'code' : 'password';
}

/** Where Back goes from a step (null on the first one, where Back leaves the screen). */
export function stepBefore(step: SignupStep, verificationRequired: boolean): SignupStep | null {
  if (step === 'details') return null;
  if (step === 'code') return 'details';
  return verificationRequired ? 'code' : 'details';
}

/** Digits only, at most six: what a pasted or auto-filled code ("123 456", "Code: 123456") boils down to. */
export function onlyCodeDigits(text: string): string {
  return text.replace(/\D/g, '').slice(0, CODE_LENGTH);
}

/** The code of a password reset ran out, was used or was guessed wrong too often: the rider needs a new one. */
export const isDeadResetCode = (err: unknown) => (err as { code?: unknown } | null)?.code === 'INVALID_RESET_CODE';

export const isUnknownEmail = (err: unknown) => (err as { code?: unknown } | null)?.code === 'EMAIL_NOT_REGISTERED';

export const isEmail = (email: string) => EMAIL.test(email.trim());

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** What is wrong with the first page, in words for the rider; null when it can be sent. */
export function detailsProblem(fullName: string, email: string): string | null {
  if (fullName.trim().length < 2) return 'Enter your full name.';
  if (!EMAIL.test(email.trim())) return 'Enter a valid email address.';
  return null;
}

/** What is wrong with the password page, in words for the rider; null when it can be sent. */
export function passwordProblem(password: string, confirm: string, minLength: number): string | null {
  if (password.length < minLength) return `Your password needs at least ${minLength} characters.`;
  if (password !== confirm) return 'The two passwords do not match.';
  return null;
}
