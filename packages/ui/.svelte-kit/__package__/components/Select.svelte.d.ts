type $$ComponentProps = {
    label: string;
    value?: string | undefined;
    options: {
        value: string;
        label: string;
        disabled?: boolean;
    }[];
    hint?: string;
    hideLabel?: boolean;
    id?: string;
    disabled?: boolean;
    onchange?: (v: string) => void;
};
declare const Select: import("svelte").Component<$$ComponentProps, {}, "value">;
type Select = ReturnType<typeof Select>;
export default Select;
