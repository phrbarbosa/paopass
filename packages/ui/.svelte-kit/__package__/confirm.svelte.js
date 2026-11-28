export const confirmState = $state({ current: null });
function ask(req) {
    confirmState.current?.resolve(null);
    return new Promise((resolve) => (confirmState.current = { ...req, resolve }));
}
export async function confirmAction(req) {
    return (await ask(req)) === true;
}
export async function promptValue(req) {
    const v = await ask(req);
    return typeof v === "string" ? v : null;
}
export function settleConfirm(v) {
    const c = confirmState.current;
    confirmState.current = null;
    c?.resolve(v);
}
