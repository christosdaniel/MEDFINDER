// Password rules for new and changed passwords. Existing passwords keep working;
// weak ones are flagged so the apps can ask the user to change them.
import fs from 'node:fs';
import bcrypt from 'bcryptjs';

const COMMON = new Set(fs.readFileSync(new URL('./common-passwords.txt', import.meta.url), 'utf8').split('\n').map((s) => s.trim()).filter(Boolean));

export const hashPassword = (pw) => bcrypt.hash(pw, 12);
export const checkPassword = (pw, hash) => (hash ? bcrypt.compare(String(pw ?? ''), hash) : Promise.resolve(false));

/** Returns an error message, or null when the password is acceptable. */
export function checkPasswordPolicy(password, { phone, email } = {}) {
  const pw = String(password ?? '');
  if (pw.length < 8) return 'Password must be at least 8 characters';
  if (pw.length > 100) return 'Password must be at most 100 characters';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain at least one letter and a number';
  if (COMMON.has(pw.toLowerCase())) return 'This password is too common. Please choose another one';
  const lower = pw.toLowerCase();
  const digits = String(phone || '').replace(/\D/g, '').slice(-9);
  if (digits.length >= 7 && lower.replace(/\D/g, '').includes(digits)) return 'Password must not contain your phone number';
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && lower.includes(local)) return 'Password must not contain your email address';
  return null;
}
