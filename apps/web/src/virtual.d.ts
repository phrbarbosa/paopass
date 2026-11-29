declare module "virtual:brand" {
  const brand: {
    name: string;
    shortName: string;
    tagline: { en: string; pt: string };
    accent?: string;
    defaultTheme: string;
    themes: { id: string; label: { en: string; pt: string } }[];
    iconBackground: string;
    supportUrl: string;
    emailFromName: string;
    sourceUrl: string;
  };
  export default brand;
}
declare module "virtual:build-info" {
  const info: { version: string; commit: string; builtAt: string };
  export default info;
}
declare module "virtual:themes.css";
declare module "virtual:challenge" {
  /** Origin of the bot-check page this vault may frame (PAOPASS_CHALLENGE_ORIGIN), or "". */
  const origin: string;
  export default origin;
}

interface Window {
  __paopassTheme?: { set(theme: string, mode: string): void };
}
