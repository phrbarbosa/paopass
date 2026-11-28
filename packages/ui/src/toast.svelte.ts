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
export const toasts = $state<Toast[]>([]);

export function dismissToast(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

export function showToast(message: string, opts: { kind?: ToastKind; action?: Toast["action"]; timeout?: number } = {}): number {
  const id = ++seq;
  toasts.push({ id, kind: opts.kind ?? "info", message, action: opts.action });
  while (toasts.length > 3) dismissToast(toasts[0]!.id);
  const ms = opts.timeout ?? (opts.action ? 8000 : opts.kind === "error" ? 7000 : 4000);
  timers.set(
    id,
    setTimeout(() => dismissToast(id), ms),
  );
  return id;
}
