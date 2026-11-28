/**
 * Tiny i18n for the extension UI (popup, inline menu, in-page icon). English is the source;
 * every other language must define every key (checked by the type system and a unit test).
 * The language follows `navigator.language` unless the user picked one in Settings.
 */
import type { LangSetting } from "./settings.ts";

const en = {
  "app.name": "PaoPass",
  working: "Working…",
  continue: "Continue",
  cancel: "Cancel",
  back: "Back",
  close: "Close",
  save: "Save",
  update: "Update",
  copy: "Copy",
  edit: "Edit",
  fill: "Fill",
  lock: "Lock",
  logout: "Log out",
  settings: "Settings",
  search: "Search",
  "search.label": "Search items (press / to focus)",
  openVault: "Open the web vault",
  copied: "Copied — the clipboard clears in {s} s",
  saved: "Saved",

  "instance.label": "Connected server",
  "setup.title": "Connect to your PaoPass server",
  "setup.server": "Server address",
  "setup.hint": "The address of the PaoPass instance you use. Check it carefully: PaoPass only talks to this server.",

  "login.title": "Log in",
  "login.submit": "Log in",
  email: "E-mail",
  masterPassword: "Master password",
  "secretKey.placeholder": "Secret Key (PP1-…)",
  "secretKey.label": "Secret Key",
  changeServer: "Change server",
  "twoFactor.title": "Two-factor authentication",
  "twoFactor.hint": "Enter the code from your authenticator app, or a recovery code.",
  "twoFactor.code": "Two-factor code",
  "twoFactor.invalid": "That code was not accepted. Try the current one.",
  verify: "Verify",

  "locked.title": "Locked",
  unlock: "Unlock",

  thisSite: "This site",
  allItems: "All items",
  results: "Results",
  noItems: "No items yet.",
  noResults: "Nothing matches your search.",
  favorite: "Favorite",
  newLogin: "New login",
  generator: "Generator",

  "pending.new": "Save the login for {host}?",
  "pending.update": "Update the saved password for {host}?",
  notNow: "Not now",
  never: "Never for this site",

  username: "Username",
  password: "Password",
  totp: "One-time code",
  "totp.remaining": "{s} s left",
  showPassword: "Show password",
  hidePassword: "Hide password",
  fillHere: "Fill on this page",
  "card.number": "Card number",
  "card.cvv": "Security code",
  "card.holder": "Cardholder",
  "card.expiry": "Expiry",
  alias: "Alias",
  note: "Note",
  "item.openInVault": "Open the web vault to see this item.",
  newAlias: "New alias",
  "newAlias.title": "Create an e-mail alias for this site and copy it",
  copyUsername: "Copy username",
  copyPassword: "Copy password",
  copyCode: "Copy one-time code",

  "edit.new": "New login",
  "edit.edit": "Edit login",
  title: "Title",
  website: "Website",
  "totp.secret": "Authenticator key (optional)",
  generate: "Generate a password",

  "gen.title": "Password generator",
  "gen.length": "Length",
  "gen.symbols": "Symbols (!@#…)",
  "gen.digits": "Digits",
  "gen.uppercase": "Uppercase letters",
  "gen.passphrase": "Passphrase (words)",
  "gen.words": "Words",
  "gen.again": "Generate another",
  "gen.use": "Use this password",
  "gen.bits": "≈ {bits} bits of entropy",

  "settings.security": "Security",
  "settings.autolock": "Lock after inactivity",
  "autolock.1": "1 minute",
  "autolock.5": "5 minutes",
  "autolock.15": "15 minutes",
  "autolock.60": "1 hour",
  "autolock.0": "Never (until the browser closes)",
  "settings.systemLock": "Lock when the computer locks",
  "settings.inline": "Show the PaoPass menu in web pages",
  "settings.clipCheck": "Only clear the clipboard if it still holds what PaoPass copied (asks to read the clipboard)",
  "settings.appearance": "Appearance",
  "settings.theme": "Theme",
  "settings.mode": "Mode",
  "mode.system": "System",
  "mode.light": "Light",
  "mode.dark": "Dark",
  "settings.lang": "Language",
  "lang.auto": "Automatic",
  "lang.en": "English",
  "lang.pt-BR": "Português (Brasil)",
  "theme.amber": "Amber",
  "theme.ocean": "Ocean",
  "theme.forest": "Forest",
  "theme.graphite": "Graphite",
  "theme.violet": "Violet",
  "theme.contrast": "High contrast",
  "settings.account": "Account",
  "settings.signedInAs": "Signed in as {email}",

  "confirm.crossSite": "This form belongs to {frame} but is embedded in a page from {top}. Fill it only if you trust {top}.",
  "confirm.insecure": "{frame} does not use a secure connection (http). Anyone on the network could read what is filled.",
  "confirm.fill": "Fill anyway",

  "inline.iconLabel": "Open PaoPass",
  "inline.unlock": "Unlock PaoPass",
  "inline.locked": "PaoPass is locked.",
  "inline.noLogins": "No saved logins for {host}.",
  "inline.noCards": "No saved cards.",
  "inline.noIdentities": "No saved identities.",
  "inline.noTotp": "No saved one-time codes for {host}.",
  "inline.generated": "Use a generated password",
  "inline.alias": "Create an e-mail alias",
  "inline.saveTitle": "Save this login to PaoPass?",
  "inline.updateTitle": "Update the password in PaoPass?",
  "inline.dismiss": "Dismiss",
  "inline.notFilled": "Nothing was filled: no visible field accepted the value.",
  "inline.menu": "PaoPass suggestions",

  "err.locked": "PaoPass is locked.",
  "err.notForSite": "This login is not saved for this site.",
  "err.noForm": "No visible form on this page could be filled.",
  "err.noServer": "No PaoPass server answered at that address.",
  "err.https": "The server must use https://",
  "err.badLogin": "Wrong e-mail, password or Secret Key.",
  "err.wrongMaster": "Wrong master password.",
  "err.personalVault": "Your personal vault failed verification. Open the web vault and check Settings → Activity.",
  "err.notLogin": "This item is not a login.",
  "err.noTotp": "This login has no one-time code.",
  "err.nothingToSave": "Nothing to save.",
  "err.badUrl": "That website address is not valid.",
  "err.badTotp": "That authenticator key is not valid (use the otpauth:// link or the base32 key).",
  "err.expired": "This menu expired. Click the PaoPass icon again.",
  "err.generic": "Something went wrong.",
} as const;

export type Key = keyof typeof en;

const ptBR: Record<Key, string> = {
  "app.name": "PaoPass",
  working: "Processando…",
  continue: "Continuar",
  cancel: "Cancelar",
  back: "Voltar",
  close: "Fechar",
  save: "Salvar",
  update: "Atualizar",
  copy: "Copiar",
  edit: "Editar",
  fill: "Preencher",
  lock: "Bloquear",
  logout: "Sair",
  settings: "Configurações",
  search: "Buscar",
  "search.label": "Buscar itens (tecle / para focar)",
  openVault: "Abrir o cofre web",
  copied: "Copiado — a área de transferência será limpa em {s} s",
  saved: "Salvo",

  "instance.label": "Servidor conectado",
  "setup.title": "Conecte ao seu servidor PaoPass",
  "setup.server": "Endereço do servidor",
  "setup.hint": "O endereço da instância PaoPass que você usa. Confira com cuidado: o PaoPass só conversa com este servidor.",

  "login.title": "Entrar",
  "login.submit": "Entrar",
  email: "E-mail",
  masterPassword: "Senha mestra",
  "secretKey.placeholder": "Secret Key (PP1-…)",
  "secretKey.label": "Secret Key",
  changeServer: "Trocar de servidor",
  "twoFactor.title": "Verificação em duas etapas",
  "twoFactor.hint": "Digite o código do seu app autenticador ou um código de recuperação.",
  "twoFactor.code": "Código de verificação",
  "twoFactor.invalid": "Esse código não foi aceito. Tente o código atual.",
  verify: "Verificar",

  "locked.title": "Bloqueado",
  unlock: "Desbloquear",

  thisSite: "Este site",
  allItems: "Todos os itens",
  results: "Resultados",
  noItems: "Nenhum item ainda.",
  noResults: "Nada encontrado.",
  favorite: "Favorito",
  newLogin: "Novo login",
  generator: "Gerador",

  "pending.new": "Salvar o login de {host}?",
  "pending.update": "Atualizar a senha salva de {host}?",
  notNow: "Agora não",
  never: "Nunca neste site",

  username: "Usuário",
  password: "Senha",
  totp: "Código de uso único",
  "totp.remaining": "faltam {s} s",
  showPassword: "Mostrar senha",
  hidePassword: "Ocultar senha",
  fillHere: "Preencher nesta página",
  "card.number": "Número do cartão",
  "card.cvv": "Código de segurança",
  "card.holder": "Titular",
  "card.expiry": "Validade",
  alias: "Alias",
  note: "Nota",
  "item.openInVault": "Abra o cofre web para ver este item.",
  newAlias: "Novo alias",
  "newAlias.title": "Criar um alias de e-mail para este site e copiá-lo",
  copyUsername: "Copiar usuário",
  copyPassword: "Copiar senha",
  copyCode: "Copiar código de uso único",

  "edit.new": "Novo login",
  "edit.edit": "Editar login",
  title: "Título",
  website: "Site",
  "totp.secret": "Chave do autenticador (opcional)",
  generate: "Gerar uma senha",

  "gen.title": "Gerador de senhas",
  "gen.length": "Tamanho",
  "gen.symbols": "Símbolos (!@#…)",
  "gen.digits": "Dígitos",
  "gen.uppercase": "Letras maiúsculas",
  "gen.passphrase": "Frase-senha (palavras)",
  "gen.words": "Palavras",
  "gen.again": "Gerar outra",
  "gen.use": "Usar esta senha",
  "gen.bits": "≈ {bits} bits de entropia",

  "settings.security": "Segurança",
  "settings.autolock": "Bloquear após inatividade",
  "autolock.1": "1 minuto",
  "autolock.5": "5 minutos",
  "autolock.15": "15 minutos",
  "autolock.60": "1 hora",
  "autolock.0": "Nunca (até fechar o navegador)",
  "settings.systemLock": "Bloquear quando o computador for bloqueado",
  "settings.inline": "Mostrar o menu do PaoPass nas páginas",
  "settings.clipCheck": "Só limpar a área de transferência se ela ainda tiver o que o PaoPass copiou (pede permissão de leitura)",
  "settings.appearance": "Aparência",
  "settings.theme": "Tema",
  "settings.mode": "Modo",
  "mode.system": "Sistema",
  "mode.light": "Claro",
  "mode.dark": "Escuro",
  "settings.lang": "Idioma",
  "lang.auto": "Automático",
  "lang.en": "English",
  "lang.pt-BR": "Português (Brasil)",
  "theme.amber": "Âmbar",
  "theme.ocean": "Oceano",
  "theme.forest": "Floresta",
  "theme.graphite": "Grafite",
  "theme.violet": "Violeta",
  "theme.contrast": "Alto contraste",
  "settings.account": "Conta",
  "settings.signedInAs": "Conectado como {email}",

  "confirm.crossSite": "Este formulário é de {frame}, mas está embutido numa página de {top}. Preencha só se você confia em {top}.",
  "confirm.insecure": "{frame} não usa conexão segura (http). Qualquer um na rede poderia ler o que for preenchido.",
  "confirm.fill": "Preencher mesmo assim",

  "inline.iconLabel": "Abrir o PaoPass",
  "inline.unlock": "Desbloquear o PaoPass",
  "inline.locked": "O PaoPass está bloqueado.",
  "inline.noLogins": "Nenhum login salvo para {host}.",
  "inline.noCards": "Nenhum cartão salvo.",
  "inline.noIdentities": "Nenhuma identidade salva.",
  "inline.noTotp": "Nenhum código de uso único salvo para {host}.",
  "inline.generated": "Usar uma senha gerada",
  "inline.alias": "Criar um alias de e-mail",
  "inline.saveTitle": "Salvar este login no PaoPass?",
  "inline.updateTitle": "Atualizar a senha no PaoPass?",
  "inline.dismiss": "Dispensar",
  "inline.notFilled": "Nada foi preenchido: nenhum campo visível aceitou o valor.",
  "inline.menu": "Sugestões do PaoPass",

  "err.locked": "O PaoPass está bloqueado.",
  "err.notForSite": "Este login não está salvo para este site.",
  "err.noForm": "Nenhum formulário visível nesta página pôde ser preenchido.",
  "err.noServer": "Nenhum servidor PaoPass respondeu nesse endereço.",
  "err.https": "O servidor precisa usar https://",
  "err.badLogin": "E-mail, senha ou Secret Key incorretos.",
  "err.wrongMaster": "Senha mestra incorreta.",
  "err.personalVault": "Seu cofre pessoal falhou na verificação. Abra o cofre web e veja Configurações → Atividade.",
  "err.notLogin": "Este item não é um login.",
  "err.noTotp": "Este login não tem código de uso único.",
  "err.nothingToSave": "Nada para salvar.",
  "err.badUrl": "Esse endereço de site não é válido.",
  "err.badTotp": "Essa chave de autenticador não é válida (use o link otpauth:// ou a chave base32).",
  "err.expired": "Este menu expirou. Clique no ícone do PaoPass de novo.",
  "err.generic": "Algo deu errado.",
};

export type Lang = "en" | "pt-BR";
export const DICTS: Record<Lang, Record<Key, string>> = { en, "pt-BR": ptBR };

export function detectLang(navLang: string | undefined): Lang {
  return navLang?.toLowerCase().startsWith("pt") ? "pt-BR" : "en";
}

let lang: Lang = detectLang(typeof navigator === "undefined" ? undefined : navigator.language);

export function setLang(setting: LangSetting) {
  lang = setting === "auto" ? detectLang(typeof navigator === "undefined" ? undefined : navigator.language) : setting;
  if (typeof document !== "undefined" && document.documentElement && location.protocol.endsWith("-extension:")) {
    document.documentElement.lang = lang;
  }
}

export function currentLang(): Lang {
  return lang;
}

export function t(key: Key, vars: Record<string, string | number> = {}): string {
  return DICTS[lang][key].replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
}

export function isKey(s: string): s is Key {
  return Object.hasOwn(en, s);
}

/** Background errors travel as "err.*" keys; anything else (server text) is shown as is. */
export function errorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return isKey(msg) ? t(msg) : msg || t("err.generic");
}
