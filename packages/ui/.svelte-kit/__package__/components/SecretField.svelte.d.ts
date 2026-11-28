import type { HTMLInputAttributes } from "svelte/elements";
type $$ComponentProps = HTMLInputAttributes & {
    label: string;
    value?: string | undefined;
    revealed?: boolean;
    hint?: string;
    error?: string;
    oncopy?: (v: string) => void;
    ongenerate?: () => void;
};
declare const SecretField: import("svelte").Component<$$ComponentProps, {}, "value" | "revealed">;
type SecretField = ReturnType<typeof SecretField>;
export default SecretField;
