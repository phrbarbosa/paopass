let seq = 0;
/** Unique DOM id for label/aria wiring (stable for the component's lifetime). */
export const uid = (prefix: string) => `${prefix}-${(++seq).toString(36)}`;
