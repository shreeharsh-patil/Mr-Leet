import { useEffect, useState } from 'react';

function isPageDark(): boolean {
  return document.documentElement.classList.contains('dark');
}

/** LeetCode marks its dark theme with a class on <html>. */
export function usePageTheme(): boolean {
  const [dark, setDark] = useState(isPageDark);
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(isPageDark()));
    observer.observe(document.documentElement, { attributeFilter: ['class'] });
    setDark(isPageDark());
    return () => observer.disconnect();
  }, []);
  return dark;
}
