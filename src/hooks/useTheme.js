import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** Dark/light theme: follows the saved choice, or the system preference until one is made. */
export function useTheme() {
  const [darkMode, setDarkMode] = useState(false);
  const transitionTimer = useRef(0);

  // Before first paint, so a saved dark theme never flashes light
  useLayoutEffect(() => {
    const savedTheme = localStorage.getItem('theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

    if (savedTheme === 'dark' || (!savedTheme && prefersDark)) {
      setDarkMode(true);
      document.documentElement.classList.add('dark');
    }
  }, []);

  const changeDarkMode = useCallback((dark) => {
    const root = document.documentElement;

    // Cross-fade colors for this switch only
    root.classList.add('theme-transition');
    window.clearTimeout(transitionTimer.current);
    transitionTimer.current = window.setTimeout(() => root.classList.remove('theme-transition'), 250);

    root.classList.toggle('dark', dark);
    localStorage.setItem('theme', dark ? 'dark' : 'light');
    setDarkMode(dark);
  }, []);

  return [darkMode, changeDarkMode];
}
