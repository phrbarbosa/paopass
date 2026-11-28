let timer: ReturnType<typeof setTimeout> | undefined;
export const CLEAR_AFTER_MS = 30_000;

/** Copy a secret and wipe the clipboard after 30 s (if the page is still alive). */
export async function copySecret(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
  clearTimeout(timer);
  timer = setTimeout(() => {
    navigator.clipboard.writeText("").catch(() => {});
  }, CLEAR_AFTER_MS);
}
