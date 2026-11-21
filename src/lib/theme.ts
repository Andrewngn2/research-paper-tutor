/** Appearance preference for the signed-in workspace and account pages. "system" means no saved choice, which shows the default dark theme. */
export type ThemePreference = "system" | "light" | "dark";

export const THEME_STORAGE_KEY = "rpt-theme";
export const THEME_PREFERENCES: readonly ThemePreference[] = ["system", "light", "dark"];

export function parseThemePreference(value: string | null): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

/** Runs in <head> before first paint so a saved choice never flashes the other theme. */
export const THEME_BOOTSTRAP_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
