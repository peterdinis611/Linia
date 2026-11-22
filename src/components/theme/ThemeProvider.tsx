"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  themeCookie,
  themeFromCookieString,
  type ResolvedTheme,
  type Theme,
} from "@/lib/theme";

type ThemeContextValue = {
  theme: Theme;
  resolved: ResolvedTheme;
  setTheme: (theme: Theme) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

const useIsoLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function persistTheme(theme: Theme) {
  document.cookie = `${themeCookie}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function resolveTheme(theme: Theme): ResolvedTheme {
  if (theme === "dark") return "dark";
  if (theme === "light") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyResolved(resolved: ResolvedTheme) {
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.style.colorScheme = resolved;
}

function readClientTheme(): { theme: Theme; resolved: ResolvedTheme } {
  if (typeof window === "undefined") {
    return { theme: "system", resolved: "light" };
  }
  const theme = themeFromCookieString(document.cookie);
  return { theme, resolved: resolveTheme(theme) };
}

export function ThemeProvider({
  children,
  initialTheme,
  initialResolved,
}: {
  children: ReactNode;
  initialTheme?: Theme;
  initialResolved?: ResolvedTheme;
}) {
  const [theme, setThemeState] = useState<Theme>(
    () => initialTheme ?? readClientTheme().theme,
  );
  const [resolved, setResolved] = useState<ResolvedTheme>(
    () =>
      initialResolved ??
      (initialTheme === "dark"
        ? "dark"
        : initialTheme === "light"
          ? "light"
          : readClientTheme().resolved),
  );

  useIsoLayoutEffect(() => {
    const next = resolveTheme(theme);
    applyResolved(next);
    setResolved(next);
    persistTheme(theme);
    if (theme !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const value = resolveTheme("system");
      applyResolved(value);
      setResolved(value);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme]);

  const value = useMemo(
    () => ({
      theme,
      resolved,
      setTheme: (next: Theme) => {
        persistTheme(next);
        setThemeState(next);
      },
    }),
    [theme, resolved],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return value;
}
