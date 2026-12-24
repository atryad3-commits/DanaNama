import {useCallback, useEffect, useState} from 'react';

export type AppTheme = 'daylight' | 'paper' | 'dark';

const THEME_STORAGE_KEY = 'dananama_theme';
const THEME_CHANGE_EVENT = 'dananama:theme-change';

const THEME_META_COLOR: Record<AppTheme, string> = {
  daylight: '#0B63A6',
  paper: '#0F766E',
  dark: '#0A101D',
};

export const THEME_OPTIONS: Array<{
  id: AppTheme;
  label: string;
  shortLabel: string;
  description: string;
  swatches: [string, string, string];
}> = [
  {
    id: 'daylight',
    label: 'سپیدِ روز',
    shortLabel: 'سپید',
    description: 'بوم خنک و شفاف با لاجوردی دقیق و کنتراست عالی برای کار روزانه',
    swatches: ['#F3F6FA', '#FFFFFF', '#0B63A6'],
  },
  {
    id: 'paper',
    label: 'کاغذ مطالعه',
    shortLabel: 'کاغذ',
    description: 'رنگ گرم کاغذی و سبزِ یشمی آرامش‌بخش برای مطالعه طولانی بدون خستگی چشم',
    swatches: ['#F6F1E7', '#FFFDF8', '#0F766E'],
  },
  {
    id: 'dark',
    label: 'شبانه آرام',
    shortLabel: 'شب',
    description: 'سرمه‌ایِ عمیق با کنتراست کنترل‌شده و متن روشن برای محیط‌های کم‌نور',
    swatches: ['#0A101D', '#131D33', '#5BC0F8'],
  },
];

export function readStoredTheme(): AppTheme {
  try {
    const val = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'daylight' || val === 'paper' || val === 'dark') {
      return val;
    }
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // ignore storage access issues
  }
  return 'daylight';
}

export function applyThemeToDocument(theme: AppTheme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.classList.toggle('dark', theme === 'dark');

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', THEME_META_COLOR[theme]);
  }
}

export function useAppTheme() {
  const [theme, setThemeState] = useState<AppTheme>(() => readStoredTheme());

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    const onExternalChange = (e: Event) => {
      const detail = (e as CustomEvent<AppTheme>).detail;
      if (detail === 'daylight' || detail === 'paper' || detail === 'dark') {
        setThemeState(detail);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        setThemeState(readStoredTheme());
      }
    };
    window.addEventListener(THEME_CHANGE_EVENT, onExternalChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onExternalChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setTheme = useCallback((nextTheme: AppTheme) => {
    setThemeState(nextTheme);
    applyThemeToDocument(nextTheme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<AppTheme>(THEME_CHANGE_EVENT, {detail: nextTheme}));
  }, []);

  return {theme, setTheme};
}
