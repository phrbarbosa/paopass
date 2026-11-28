/** Toast queue: polite announcements for success/info, assertive for errors; optional action (e.g. Undo). */
export type ToastKind = "info" | "success" | "error";
export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  action?: { label: string; run: () => void | Promise<void> };
}

let seq = 0;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const durations = new Map<number, number>();
export const toasts = $state<Toast[]>([]);

export function dismissToast(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  durations.delete(id);
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

export function showToast(message: string, opts: { kind?: ToastKind; action?: Toast["action"]; timeout?: number } = {}): number {
  const id = ++seq;
  toasts.push({ id, kind: opts.kind ?? "info", message, action: opts.action });
  while (toasts.length > 3) dismissToast(toasts[0]!.id);
  const ms = opts.timeout ?? (opts.action ? 12000 : opts.kind === "error" ? 8000 : 4500);
  durations.set(id, ms);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), ms),
  );
  return id;
}

/** Hovering or focusing a toast pauses its timer (WCAG 2.2.1 timing adjustable). */
export function pauseToasts() {
  for (const t of timers.values()) clearTimeout(t);
}
export function resumeToasts() {
  for (const [id, ms] of durations)
    if (toasts.some((t) => t.id === id))
      timers.set(
        id,
        setTimeout(() => dismissToast(id), Math.max(ms / 2, 3000)),
      );
}
