import type { Snippet } from "svelte";
type $$ComponentProps = {
    label: string;
    value: string;
    secret?: boolean;
    mono?: boolean;
    href?: string;
    oncopy?: (v: string) => void;
    children?: Snippet;
    display?: Snippet;
};
declare const Field: import("svelte").Component<$$ComponentProps, {}, "">;
type Field = ReturnType<typeof Field>;
export default Field;
