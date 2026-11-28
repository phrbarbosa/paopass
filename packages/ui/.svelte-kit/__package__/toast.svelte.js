let seq = 0;
const timers = new Map();
export const toasts = $state([]);
export function dismissToast(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const i = toasts.findIndex((t) => t.id === id);
    if (i >= 0)
        toasts.splice(i, 1);
}
export function showToast(message, opts = {}) {
    const id = ++seq;
    toasts.push({ id, kind: opts.kind ?? "info", message, action: opts.action });
    while (toasts.length > 3)
        dismissToast(toasts[0].id);
    const ms = opts.timeout ?? (opts.action ? 8000 : opts.kind === "error" ? 7000 : 4000);
    timers.set(id, setTimeout(() => dismissToast(id), ms));
    return id;
}
