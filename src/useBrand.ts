import { useEffect } from 'react';

/**
 * One origin, two identities: the landing page stays "MyRegister"; the signed-in school app
 * (login, signup, dashboard) is "Shule Yangu". This hook swaps the tab title, theme colour and
 * favicon while a school screen is mounted and restores the previous values on unmount.
 */
export type Brand = 'shule' | 'core';

const BRANDS: Record<Brand, { title: string; theme: string; icon: string; iconType: string }> = {
  shule: { title: 'Shule Yangu – School Register & Parent SMS', theme: '#0d1117', icon: '/icons/sy/icon.svg', iconType: 'image/svg+xml' },
  core:  { title: "MyRegister – Kenya's School Register & Parent SMS Platform", theme: '#0d1117', icon: '/icon.svg', iconType: 'image/svg+xml' },
};

export function useBrand(brand: Brand): void {
  useEffect(() => {
    const b = BRANDS[brand];
    const prevTitle = document.title;
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
    const prevTheme = theme?.content;
    const prevIcon = icon?.getAttribute('href');
    document.title = b.title;
    if (theme) theme.content = b.theme;
    if (icon) icon.setAttribute('href', b.icon);
    return () => {
      document.title = prevTitle;
      if (theme && prevTheme !== undefined) theme.content = prevTheme;
      if (icon && prevIcon) icon.setAttribute('href', prevIcon);
    };
  }, [brand]);
}
