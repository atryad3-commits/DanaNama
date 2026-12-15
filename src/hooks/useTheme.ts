import {useCallback, useEffect, useState} from 'react';

export type AppTheme = 'daylight' | 'paper' | 'dark';

const THEME_STORAGE_KEY = 'dananama_theme';
const THEME_CHANGE_EVENT = 'dananama:theme-change';

const THEME_META_COLOR: Record<AppTheme, string> = {
  daylight: '#0369A1',
  paper: '#0F766E',
  dark: '#0B1120',
};

export const THEME_OPTIONS: Array<{
  id: AppTheme;
  label: string;
  description: string;
  swatches: [string, string, string];
}> = [
  {
    id: 'daylight',
    label: 'سپیدِ روز',
    description: 'پس‌زمینه روشن و شفاف با آبی فیروزه‌ای ملایم و کنتراست عالی',
    swatches: ['#F4F7FB', '#FFFFFF', '#0369A1'],
  },
  {
    id: 'paper',
    label: 'کاغذ مطالعه',
    description: 'رنگ گرم کتابی و سبزِ یشمی آرامش‌بخش برای مطالعه طولانی بدون خستگی چشم',
    swatches: ['#F8F4EC', '#FFFDF9', '#0F766E'],
  },
  {
    id: 'dark',
    label: 'شبانه آرام',
    description: 'سرمه‌ایِ تیره استاندارد با متون روشن و خوانا برای محیط‌های کم‌نور',
    swatches: ['#0B1120', '#131C31', '#38BDF8'],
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
