/**
 * Built-in strings of the UI kit (screen-reader labels, default buttons). The host app replaces
 * them when its language changes: `setUiText({ show: "Mostrar", ... })`.
 */
export declare const uiText: {
    show: string;
    hide: string;
    copy: string;
    copied: string;
    close: string;
    cancel: string;
    confirm: string;
    dismiss: string;
    generate: string;
    more: string;
    loading: string;
    strength: string[];
    bits: string;
};
export declare function setUiText(t: Partial<typeof uiText>): void;
