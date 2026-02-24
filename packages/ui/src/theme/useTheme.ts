import { darkTheme, lightTheme } from "./tokens";
import { DashboardTheme, ThemeMode } from "./types";

export function themeForMode(mode: ThemeMode): DashboardTheme {
  return mode === "dark" ? darkTheme : lightTheme;
}

export function toggleThemeMode(current: ThemeMode): ThemeMode {
  return current === "dark" ? "light" : "dark";
}
