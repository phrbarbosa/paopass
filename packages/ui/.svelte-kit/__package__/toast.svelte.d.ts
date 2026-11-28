/** Toast queue: polite announcements for success/info, assertive for errors; optional action (e.g. Undo). */
export type ToastKind = "info" | "success" | "error";
export interface Toast {
    id: number;
    kind: ToastKind;
    message: string;
    action?: {
        label: string;
        run: () => void | Promise<void>;
    };
}
export declare const toasts: Toast[];
export declare function dismissToast(id: number): void;
export declare function showToast(message: string, opts?: {
    kind?: ToastKind;
    action?: Toast["action"];
    timeout?: number;
}): number;
