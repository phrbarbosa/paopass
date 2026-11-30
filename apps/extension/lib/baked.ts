/**
 * The server this build was made for (PAOPASS_SERVER at build time, `pnpm run
 * provision-extension`), or undefined in the generic build. It is part of the extension's own
 * code, never something a server sends: on first install the background connects to it, and
 * "Change server" offers it again.
 */
export const BAKED_SERVER: string | undefined = (import.meta.env.PAOPASS_SERVER as string | undefined) || undefined;
