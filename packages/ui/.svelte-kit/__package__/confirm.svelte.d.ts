/** Promise-based confirm/prompt dialogs (replaces window.confirm / window.prompt). */
export interface ConfirmRequest {
    title: string;
    message?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    /** When set, the dialog asks for a value and resolves with it. */
    input?: {
        label: string;
        value?: string;
        type?: "text" | "password";
        autocomplete?: string;
        required?: boolean;
    };
}
interface Pending extends ConfirmRequest {
    resolve: (v: string | boolean | null) => void;
}
export declare const confirmState: {
    current: Pending | null;
};
export declare function confirmAction(req: Omit<ConfirmRequest, "input">): Promise<boolean>;
export declare function promptValue(req: ConfirmRequest & {
    input: NonNullable<ConfirmRequest["input"]>;
}): Promise<string | null>;
export declare function settleConfirm(v: string | boolean | null): void;
export {};
