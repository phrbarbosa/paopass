/** localStorage for non-sensitive preferences only (language, theme). Never secrets. */
export function getPref(key: string): string | null {
  try {
    return localStorage.getItem(`paopass:${key}`);
  } catch {
    return null;
  }
}
export function setPref(key: string, value: string): void {
  try {
    localStorage.setItem(`paopass:${key}`, value);
  } catch {
    /* storage blocked: the preference lasts for this page only */
  }
}
