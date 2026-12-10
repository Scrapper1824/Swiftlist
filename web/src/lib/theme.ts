/** Dark is the default look; light is the same design system inverted. */
export type Theme = "light" | "dark";

export function getTheme(): Theme {
  try { return localStorage.getItem("theme") === "light" ? "light" : "dark"; } catch { return "dark"; }
}

export function setTheme(t: Theme) {
  try { t === "light" ? localStorage.setItem("theme", "light") : localStorage.removeItem("theme"); } catch { /* ignore */ }
  if (t === "light") document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
}
