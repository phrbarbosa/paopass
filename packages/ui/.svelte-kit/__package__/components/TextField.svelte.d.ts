import type { Snippet } from "svelte";
import type { HTMLInputAttributes } from "svelte/elements";
type $$ComponentProps = HTMLInputAttributes & {
    label: string;
    value?: string | undefined;
    hint?: string;
    error?: string;
    mono?: boolean;
    hideLabel?: boolean;
    multiline?: boolean;
    rows?: number;
    end?: Snippet;
    input?: HTMLInputElement | HTMLTextAreaElement;
};
declare const TextField: import("svelte").Component<$$ComponentProps, {}, "value" | "input">;
type TextField = ReturnType<typeof TextField>;
export default TextField;
