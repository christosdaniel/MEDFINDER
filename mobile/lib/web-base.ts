// Where the patient web app lives: "/" locally, "/MEDFINDER/app/" on GitHub Pages (EXPO_BASE_URL).
import Constants from 'expo-constants';

export const webBase = (): string => {
  const b = (Constants.expoConfig?.experiments as { baseUrl?: string } | undefined)?.baseUrl || '';
  return `${b.replace(/\/$/, '')}/`;
};
export const isIos = () => typeof navigator !== 'undefined'
  && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
export const isStandalone = () => typeof window !== 'undefined'
  && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);

/** Adds the install manifest and iPhone Home Screen tags to the page (web only, once). */
export function addInstallTags() {
  if (typeof document === 'undefined' || document.querySelector('link[rel=manifest]')) return;
  const base = webBase();
  const add = (tag: 'link' | 'meta', attrs: Record<string, string>) => {
    const el = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    document.head.appendChild(el);
  };
  add('link', { rel: 'manifest', href: `${base}manifest.webmanifest` });
  add('link', { rel: 'apple-touch-icon', href: `${base}apple-touch-icon.png` });
  add('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' });
  add('meta', { name: 'mobile-web-app-capable', content: 'yes' });
  add('meta', { name: 'apple-mobile-web-app-title', content: 'MedFinder' });
  add('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'default' });
}
