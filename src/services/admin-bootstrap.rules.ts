import { randomInt } from 'node:crypto';
import { emailSchema, mobileSchema, passwordSchema } from '../schemas/auth.schema.js';

/**
 * Inputs and password generation for `pnpm admin:create`, which gives a
 * real person SUPER_ADMIN access. Kept pure so the rules are tested.
 */

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%^*-_=+';
const ALL = UPPER + LOWER + DIGITS + SYMBOLS;

const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)]!;

/** 20 characters from a cryptographic source, with every character class the login rules need. */
export function generateAdminPassword(): string {
  const characters = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SYMBOLS)];
  while (characters.length < 20) characters.push(pick(ALL));
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const swap = randomInt(index + 1);
    [characters[index], characters[swap]] = [characters[swap]!, characters[index]!];
  }
  return characters.join('');
}

export interface AdminAccountEnv {
  ADMIN_EMAIL?: string | undefined;
  ADMIN_MOBILE?: string | undefined;
  ADMIN_NAME?: string | undefined;
  ADMIN_PASSWORD?: string | undefined;
}

export function adminAccountInput(env: AdminAccountEnv) {
  const email = emailSchema.safeParse(env.ADMIN_EMAIL ?? '');
  if (!email.success) throw new Error('ADMIN_EMAIL must be the email address the admin will sign in with.');
  const mobileRaw = env.ADMIN_MOBILE?.trim();
  if (mobileRaw && !mobileSchema.safeParse(mobileRaw).success) throw new Error('ADMIN_MOBILE must be a 10-digit Indian mobile number.');
  const passwordRaw = env.ADMIN_PASSWORD;
  if (passwordRaw && !passwordSchema.safeParse(passwordRaw).success) {
    throw new Error('ADMIN_PASSWORD needs at least 10 characters with an uppercase letter, a lowercase letter and a number (leave it empty to generate one).');
  }
  const name = env.ADMIN_NAME?.trim() || 'Kolhan Admin';
  return { email: email.data, mobile: mobileRaw || null, name, password: passwordRaw || null };
}
