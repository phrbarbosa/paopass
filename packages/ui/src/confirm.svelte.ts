/** Promise-based confirm/prompt dialogs (replaces window.confirm / window.prompt). */
export interface ConfirmRequest {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** When set, the dialog asks for a value and resolves with it. */
  input?: { label: string; value?: string; type?: "text" | "password"; autocomplete?: string; required?: boolean };
}
interface Pending extends ConfirmRequest {
  resolve: (v: string | boolean | null) => void;
}

export const confirmState = $state<{ current: Pending | null }>({ current: null });

function ask(req: ConfirmRequest): Promise<string | boolean | null> {
  confirmState.current?.resolve(null);
  return new Promise((resolve) => (confirmState.current = { ...req, resolve }));
}

export async function confirmAction(req: Omit<ConfirmRequest, "input">): Promise<boolean> {
  return (await ask(req)) === true;
}

export async function promptValue(req: ConfirmRequest & { input: NonNullable<ConfirmRequest["input"]> }): Promise<string | null> {
  const v = await ask(req);
  return typeof v === "string" ? v : null;
}

export function settleConfirm(v: string | boolean | null) {
  const c = confirmState.current;
  confirmState.current = null;
  c?.resolve(v);
}
