const API_BASE_STORAGE_KEY = 'dananama_api_base_url';

interface CapacitorWindow {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
}

export function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as CapacitorWindow;
  try {
    if (typeof win.Capacitor?.isNativePlatform === 'function') {
      return Boolean(win.Capacitor.isNativePlatform());
    }
  } catch {
    // Ignore probe errors
  }
  const proto = window.location?.protocol || '';
  return proto === 'capacitor:' || proto === 'ionic:';
}

export function normalizeHttpBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getStoredApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(API_BASE_STORAGE_KEY) || '';
    return normalizeHttpBaseUrl(raw);
  } catch {
    return '';
  }
}

export function setStoredApiBaseUrl(rawUrl: string): string {
  if (typeof window === 'undefined') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    try {
      window.localStorage.removeItem(API_BASE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    return '';
  }
  const normalized = normalizeHttpBaseUrl(trimmed);
  if (!normalized) {
    throw new Error('آدرس سرور معتبر نیست. نشانی باید با https:// یا http:// شروع شود.');
  }
  try {
    window.localStorage.setItem(API_BASE_STORAGE_KEY, normalized);
  } catch {
    throw new Error('امکان ذخیره آدرس سرور در حافظه دستگاه وجود نداشت.');
  }
  return normalized;
}

export function getApiBaseUrl(): string {
  const stored = getStoredApiBaseUrl();
  if (stored) return stored;

  const envBase =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.VITE_API_BASE_URL === 'string'
      ? normalizeHttpBaseUrl(import.meta.env.VITE_API_BASE_URL)
      : '';
  return envBase;
}

export function resolveApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  if (base) {
    return `${base}${normalizedPath}`;
  }
  if (isNativeCapacitorApp()) {
    throw new Error(
      'نسخه APK اکنون در حالت آفلاین اجرا می‌شود. تمامی آزمون‌ها، مرور لایتنر و بانک داخلی کاملاً فعال هستند؛ برای گردآوری یا تحلیل آنلاین، نشانی سرور را از بخش «تنظیمات» وارد کنید.'
    );
  }
  return normalizedPath;
}

export function getApkDownloadUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.VITE_APK_DOWNLOAD_URL === 'string'
      ? import.meta.env.VITE_APK_DOWNLOAD_URL.trim()
      : '';
  if (!envUrl) return '';
  try {
    const parsed = new URL(envUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}
