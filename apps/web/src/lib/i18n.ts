/** Tiny i18n: English strings are the keys; other languages map them. */
const pt: Record<string, string> = {
  "Log in": "Entrar",
  "Create account": "Criar conta",
  "E-mail": "E-mail",
  "Master password": "Senha mestra",
  "Confirm master password": "Confirme a senha mestra",
  "Secret Key": "Secret Key",
  "Invite code": "Código de convite",
  "Bootstrap token": "Token de inicialização",
  "First account on this server? Use the bootstrap token.": "Primeira conta neste servidor? Use o token de inicialização.",
  "I have an invite": "Tenho um convite",
  "Unlock": "Desbloquear",
  "Locked": "Bloqueado",
  "Use another account": "Usar outra conta",
  "Wrong master password": "Senha mestra incorreta",
  "Working…": "Processando…",
  "Your Emergency Kit": "Seu Kit de Emergência",
  "kit.explain": "Sua Secret Key é gerada neste dispositivo e nunca vai para o servidor. Você precisa dela, junto com a senha mestra, para entrar em um dispositivo novo. Ninguém (nem o administrador) consegue recuperá-la.",
  "Download Emergency Kit": "Baixar Kit de Emergência",
  "Copy Secret Key": "Copiar Secret Key",
  "I saved my Secret Key somewhere safe": "Guardei minha Secret Key em lugar seguro",
  "Continue": "Continuar",
  "Search": "Buscar",
  "All items": "Todos os itens",
  "Favorites": "Favoritos",
  "Trash": "Lixeira",
  "Vaults": "Cofres",
  "Tools": "Ferramentas",
  "Generator": "Gerador",
  "Import": "Importar",
  "Password health": "Saúde das senhas",
  "Settings": "Configurações",
  "Lock": "Bloquear",
  "New item": "Novo item",
  "New vault": "Novo cofre",
  "Vault name": "Nome do cofre",
  "No items yet": "Nenhum item ainda",
  "Nothing matches your search": "Nada encontrado",
  "Select an item": "Selecione um item",
  "Edit": "Editar",
  "Save": "Salvar",
  "Cancel": "Cancelar",
  "Delete": "Excluir",
  "Delete forever": "Excluir para sempre",
  "Move to trash": "Mover para a lixeira",
  "Restore": "Restaurar",
  "Copy": "Copiar",
  "Copied — clipboard clears in 30 s": "Copiado — a área de transferência será limpa em 30 s",
  "Show": "Mostrar",
  "Hide": "Ocultar",
  "Open": "Abrir",
  "Title": "Título",
  "Username": "Usuário",
  "Password": "Senha",
  "Website": "Site",
  "Websites": "Sites",
  "Add website": "Adicionar site",
  "One-time code (TOTP)": "Código de uso único (TOTP)",
  "TOTP secret or otpauth:// URI": "Segredo TOTP ou URI otpauth://",
  "Notes": "Notas",
  "Folder": "Pasta",
  "Favorite": "Favorito",
  "Custom fields": "Campos personalizados",
  "Add field": "Adicionar campo",
  "Field name": "Nome do campo",
  "Value": "Valor",
  "Type": "Tipo",
  "Login": "Login",
  "Note": "Nota",
  "Card": "Cartão",
  "Identity": "Identidade",
  "SSH key": "Chave SSH",
  "Wi-Fi": "Wi-Fi",
  "Alias": "Alias",
  "Other": "Outro",
  "Cardholder": "Titular",
  "Card number": "Número do cartão",
  "Expiry month": "Mês de validade",
  "Expiry year": "Ano de validade",
  "Security code": "Código de segurança",
  "PIN": "PIN",
  "Brand": "Bandeira",
  "Full name": "Nome completo",
  "First name": "Nome",
  "Last name": "Sobrenome",
  "Phone": "Telefone",
  "Birthdate": "Data de nascimento",
  "Company": "Empresa",
  "Job title": "Cargo",
  "Address": "Endereço",
  "City": "Cidade",
  "State": "Estado",
  "Postal code": "CEP",
  "Country": "País",
  "Private key": "Chave privada",
  "Public key": "Chave pública",
  "Fingerprint": "Fingerprint",
  "Network name (SSID)": "Nome da rede (SSID)",
  "Security": "Segurança",
  "Alias address": "Endereço do alias",
  "Passkeys": "Passkeys",
  "passkey.reference": "Somente referência — cadastre uma passkey nova neste site",
  "Generate": "Gerar",
  "Length": "Tamanho",
  "Words": "Palavras",
  "Uppercase": "Maiúsculas",
  "Lowercase": "Minúsculas",
  "Digits": "Números",
  "Symbols": "Símbolos",
  "Avoid ambiguous characters": "Evitar caracteres ambíguos",
  "Passphrase": "Frase-senha",
  "Random password": "Senha aleatória",
  "Separator": "Separador",
  "Capitalize": "Iniciais maiúsculas",
  "Include a number": "Incluir um número",
  "bits of entropy": "bits de entropia",
  "Use this password": "Usar esta senha",
  "import.title": "Importar de outro gerenciador",
  "import.explain": "Tudo é lido e criptografado neste navegador antes de ir para o servidor. Suporta Proton Pass (ZIP, ZIP criptografado com PGP, JSON ou CSV), Bitwarden (JSON sem criptografia) e CSV de navegadores.",
  "Choose file": "Escolher arquivo",
  "Export passphrase": "Senha da exportação",
  "This export is encrypted. Enter the passphrase you chose when exporting.": "Esta exportação é criptografada. Digite a senha que você escolheu ao exportar.",
  "Keep the original vaults": "Manter os cofres originais",
  "Put everything in": "Colocar tudo em",
  "Import {n} items": "Importar {n} itens",
  "Imported {n} items": "{n} itens importados",
  "items": "itens",
  "vaults": "cofres",
  "in trash": "na lixeira",
  "Warnings": "Avisos",
  "Devices": "Dispositivos",
  "This device": "Este dispositivo",
  "Revoke": "Revogar",
  "Last seen": "Visto por último",
  "Activity": "Atividade",
  "Family & invites": "Família e convites",
  "Invite someone": "Convidar alguém",
  "Role": "Papel",
  "member": "membro",
  "admin": "administrador",
  "owner": "dono",
  "Create invite": "Criar convite",
  "invite.share": "Envie este link para a pessoa (vale 7 dias, uso único). O código só aparece agora.",
  "People": "Pessoas",
  "Disable": "Desativar",
  "Enable": "Ativar",
  "Account": "Conta",
  "Your fingerprint": "Sua fingerprint",
  "fingerprint.explain": "Compare estes números pessoalmente com quem compartilha cofres com você.",
  "Log out of this device": "Sair deste dispositivo",
  "Auto-lock after": "Bloquear automaticamente após",
  "minutes": "minutos",
  "Language": "Idioma",
  "Weak": "Fraca",
  "Reused": "Reutilizada",
  "Breached": "Vazada",
  "Check breaches": "Verificar vazamentos",
  "health.explain": "A verificação de vazamentos envia apenas os 5 primeiros caracteres do hash SHA-1 de cada senha para o Have I Been Pwned (k-anonimato). Nenhuma senha sai deste dispositivo.",
  "All good": "Tudo certo",
  "seen {n} times in breaches": "vista {n} vezes em vazamentos",
  "used in {n} items": "usada em {n} itens",
  "Offline — showing cached data": "Offline — mostrando dados em cache",
  "Session ended. Log in again.": "Sessão encerrada. Entre novamente.",
  "This item changed on another device. Your view was refreshed; please review and save again.": "Este item mudou em outro dispositivo. A tela foi atualizada; revise e salve de novo.",
  "Passwords do not match": "As senhas não coincidem",
  "Use at least 12 characters": "Use pelo menos 12 caracteres",
  "Integrity warning": "Aviso de integridade",
  "integrity.explain": "Alguns itens recebidos do servidor não passaram na verificação criptográfica e foram ignorados. Se isso se repetir, o servidor pode estar comprometido.",
  "Never": "Nunca",
  "Created": "Criado",
  "Updated": "Atualizado",
  "Back": "Voltar",
  "E-mail aliases": "Aliases de e-mail",
  "aliases.explain": "Use um endereço diferente em cada site. As mensagens chegam no seu e-mail; desative um alias quando ele começar a receber spam e o remetente recebe um erro de entrega.",
  "aliases.disabled": "Os aliases não estão ativados neste servidor. O administrador precisa configurar ALIAS_DOMAIN e o Email Routing da Cloudflare (veja docs/self-host.md).",
  "alias.deleteWarn": "Mensagens para este endereço passarão a ser recusadas.",
  "Random alias": "Alias aleatório",
  "or": "ou",
  "prefix, e.g. netflix": "prefixo, ex.: netflix",
  "Create": "Criar",
  "Where will you use it? (encrypted note)": "Onde vai usar? (nota criptografada)",
  "forwarded": "encaminhadas",
  "blocked": "bloqueadas",
  "No aliases yet": "Nenhum alias ainda",
};

const dicts: Record<string, Record<string, string>> = { pt };

let lang = (() => {
  try {
    const saved = localStorage.getItem("paopass:lang");
    if (saved) return saved;
  } catch {
    /* storage blocked */
  }
  return navigator.language.toLowerCase().startsWith("pt") ? "pt" : "en";
})();

export function getLang() {
  return lang;
}

export function setLang(l: string) {
  lang = l;
  try {
    localStorage.setItem("paopass:lang", l);
  } catch {
    /* ignore */
  }
  location.reload();
}

export function t(key: string, vars: Record<string, string | number> = {}): string {
  let s = dicts[lang]?.[key] ?? (key.includes(".") ? (en[key] ?? key) : key);
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

const en: Record<string, string> = {
  "kit.explain":
    "Your Secret Key was generated on this device and never goes to the server. You need it, together with your master password, to sign in on a new device. Nobody — not even the admin — can recover it.",
  "passkey.reference": "Reference only — register a new passkey on this site",
  "import.title": "Import from another password manager",
  "import.explain":
    "Everything is read and encrypted in this browser before it reaches the server. Supports Proton Pass (ZIP, PGP-encrypted ZIP, JSON or CSV), Bitwarden (unencrypted JSON) and browser CSV files.",
  "invite.share": "Send this link to the person (valid 7 days, single use). The code is only shown now.",
  "fingerprint.explain": "Compare these numbers in person with people you share vaults with.",
  "health.explain":
    "Breach checks send only the first 5 characters of each password's SHA-1 hash to Have I Been Pwned (k-anonymity). No password leaves this device.",
  "aliases.explain":
    "Use a different address for every site. Mail arrives in your inbox; disable an alias when it starts getting spam and senders get a bounce.",
  "aliases.disabled": "Aliases are not enabled on this server. The admin must set ALIAS_DOMAIN and Cloudflare Email Routing (see docs/self-host.md).",
  "alias.deleteWarn": "Mail to this address will be rejected from now on.",
  "integrity.explain":
    "Some items from the server failed cryptographic verification and were ignored. If this keeps happening, the server may be compromised.",
};

export function fmtDate(ms: number | null | undefined): string {
  if (!ms) return t("Never");
  return new Date(ms).toLocaleString(lang === "pt" ? "pt-BR" : undefined, { dateStyle: "medium", timeStyle: "short" });
}
