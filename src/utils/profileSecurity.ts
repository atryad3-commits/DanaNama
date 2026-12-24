import {PROFILE_AVATAR_COLORS} from '../types/knowledge';

export const ACTIVE_PROFILE_STORAGE_KEY = 'dananama_active_profile_id';

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function generatePinSalt(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

/**
 * Pure Web Crypto SHA-256 salted hash for local profile PIN protection.
 * Falls back cleanly only if crypto.subtle is unavailable (e.g., insecure LAN IP).
 */
export async function hashProfilePin(pin: string, salt: string): Promise<string> {
  const normalizedPin = pin.trim();
  const payload = `dananama:v1:${salt}:${normalizedPin}`;
  const encoder = new TextEncoder();
  const data = encoder.encode(payload);

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return `sha256:${bytesToHex(new Uint8Array(digest))}`;
  }

  // Fallback non-subtle deterministic 64-bit mixing only for non-HTTPS LAN environments
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < data.length; i += 1) {
    h1 ^= data[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= data[data.length - 1 - i] ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `fb:${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export async function createSaltedPinHash(pin: string): Promise<{pinHash: string; pinSalt: string}> {
  const clean = validateProfilePin(pin);
  const pinSalt = generatePinSalt();
  const pinHash = await hashProfilePin(clean, pinSalt);
  return {pinHash, pinSalt};
}

export async function verifySaltedPinHash(
  pin: string,
  expectedHash: string | null,
  salt: string | null
): Promise<boolean> {
  if (!expectedHash || !salt) return true;
  if (!pin || !pin.trim()) return false;
  const computed = await hashProfilePin(pin, salt);
  return timingSafeEqualHex(computed, expectedHash);
}

export function normalizeDisplayName(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

export function validateDisplayName(raw: string): string {
  const clean = normalizeDisplayName(raw);
  if (clean.length < 2) {
    throw new Error('نام نمایشی باید حداقل ۲ حرف باشد.');
  }
  if (clean.length > 48) {
    throw new Error('نام نمایشی نمی‌تواند بیش از ۴۸ حرف باشد.');
  }
  return clean;
}

export function normalizeUsername(raw?: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_.-]/gu, '');
}

export function buildDefaultUsername(displayName: string, existingUsernames: ReadonlySet<string>): string {
  const base = normalizeUsername(displayName) || 'user';
  const trimmedBase = base.slice(0, 20) || 'user';
  if (!existingUsernames.has(trimmedBase)) return trimmedBase;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${trimmedBase}_${i}`;
    if (!existingUsernames.has(candidate)) return candidate;
  }
  return `${trimmedBase}_${Date.now().toString(36).slice(-4)}`;
}

export function validateProfilePin(raw: string): string {
  const clean = raw.trim();
  if (clean.length < 4) {
    throw new Error('رمز عبور اختیاری باید حداقل ۴ کاراکتر باشد.');
  }
  if (clean.length > 32) {
    throw new Error('رمز عبور نمی‌تواند بیش از ۳۲ کاراکتر باشد.');
  }
  return clean;
}

export function sanitizeAvatarColor(raw?: string): string {
  if (raw && (PROFILE_AVATAR_COLORS as readonly string[]).includes(raw)) {
    return raw;
  }
  return PROFILE_AVATAR_COLORS[0];
}

export function clampDailyGoal(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 10;
  return Math.min(200, Math.max(1, Math.trunc(raw)));
}

export function getProfileInitials(displayName: string): string {
  const clean = normalizeDisplayName(displayName);
  if (!clean) return 'ک';
  const parts = clean.split(' ').filter(Boolean);
  if (parts.length >= 2) {
    return `${Array.from(parts[0])[0] ?? ''}${Array.from(parts[1])[0] ?? ''}`;
  }
  return Array.from(parts[0]).slice(0, 2).join('');
}

export function loadActiveProfileId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_PROFILE_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveActiveProfileId(profileId: string | null): void {
  try {
    if (profileId) {
      window.localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, profileId);
    } else {
      window.localStorage.removeItem(ACTIVE_PROFILE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
}
