import type { Snippet } from "svelte";
type $$ComponentProps = {
    open?: boolean;
    title: string;
    description?: string;
    size?: "sm" | "md" | "lg";
    children?: Snippet;
    actions?: Snippet;
    onclose?: () => void;
    dismissible?: boolean;
};
declare const Dialog: import("svelte").Component<$$ComponentProps, {}, "open">;
type Dialog = ReturnType<typeof Dialog>;
export default Dialog;
