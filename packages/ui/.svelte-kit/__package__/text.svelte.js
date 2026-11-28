/**
 * Built-in strings of the UI kit (screen-reader labels, default buttons). The host app replaces
 * them when its language changes: `setUiText({ show: "Mostrar", ... })`.
 */
export const uiText = $state({
    show: "Show",
    hide: "Hide",
    copy: "Copy",
    copied: "Copied",
    close: "Close",
    cancel: "Cancel",
    confirm: "Confirm",
    dismiss: "Dismiss",
    generate: "Generate",
    more: "More actions",
    loading: "Loading…",
    strength: ["Very weak", "Weak", "Fair", "Strong", "Very strong"],
    bits: "bits",
});
export function setUiText(t) {
    Object.assign(uiText, t);
}
