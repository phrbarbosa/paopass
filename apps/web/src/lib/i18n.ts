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
  Unlock: "Desbloquear",
  Locked: "Bloqueado",
  "Use another account": "Usar outra conta",
  "Wrong master password": "Senha mestra incorreta",
  "Working…": "Processando…",
  "Your Emergency Kit": "Seu Kit de Emergência",
  "kit.explain":
    "Sua Secret Key é gerada neste dispositivo e nunca vai para o servidor. Você precisa dela, junto com a senha mestra, para entrar em um dispositivo novo. Ninguém (nem o administrador) consegue recuperá-la.",
  "Download Emergency Kit": "Baixar Kit de Emergência",
  "Copy Secret Key": "Copiar Secret Key",
  "I saved my Secret Key somewhere safe": "Guardei minha Secret Key em lugar seguro",
  Continue: "Continuar",
  Search: "Buscar",
  "All items": "Todos os itens",
  Favorites: "Favoritos",
  Trash: "Lixeira",
  Vaults: "Cofres",
  Tools: "Ferramentas",
  Generator: "Gerador",
  Import: "Importar",
  "Password health": "Saúde das senhas",
  Settings: "Configurações",
  Lock: "Bloquear",
  "New item": "Novo item",
  "New vault": "Novo cofre",
  "Vault name": "Nome do cofre",
  "No items yet": "Nenhum item ainda",
  "Nothing matches your search": "Nada encontrado",
  "Select an item": "Selecione um item",
  Edit: "Editar",
  Save: "Salvar",
  Cancel: "Cancelar",
  Delete: "Excluir",
  "Delete forever": "Excluir para sempre",
  "Move to trash": "Mover para a lixeira",
  Restore: "Restaurar",
  Copy: "Copiar",
  "Copied — clipboard clears in 30 s": "Copiado — a área de transferência será limpa em 30 s",
  Show: "Mostrar",
  Hide: "Ocultar",
  Open: "Abrir",
  Title: "Título",
  Username: "Usuário",
  Password: "Senha",
  Website: "Site",
  Websites: "Sites",
  "Add website": "Adicionar site",
  "One-time code (TOTP)": "Código de uso único (TOTP)",
  "TOTP secret or otpauth:// URI": "Segredo TOTP ou URI otpauth://",
  Notes: "Notas",
  Folder: "Pasta",
  Favorite: "Favorito",
  "Custom fields": "Campos personalizados",
  "Add field": "Adicionar campo",
  "Field name": "Nome do campo",
  Value: "Valor",
  Type: "Tipo",
  Login: "Login",
  Note: "Nota",
  Card: "Cartão",
  Identity: "Identidade",
  "SSH key": "Chave SSH",
  "Wi-Fi": "Wi-Fi",
  Alias: "Alias",
  Other: "Outro",
  Cardholder: "Titular",
  "Card number": "Número do cartão",
  "Expiry month": "Mês de validade",
  "Expiry year": "Ano de validade",
  "Security code": "Código de segurança",
  PIN: "PIN",
  Brand: "Bandeira",
  "Full name": "Nome completo",
  "First name": "Nome",
  "Last name": "Sobrenome",
  Phone: "Telefone",
  Birthdate: "Data de nascimento",
  Company: "Empresa",
  "Job title": "Cargo",
  Address: "Endereço",
  City: "Cidade",
  State: "Estado",
  "Postal code": "CEP",
  Country: "País",
  "Private key": "Chave privada",
  "Public key": "Chave pública",
  Fingerprint: "Fingerprint",
  "Network name (SSID)": "Nome da rede (SSID)",
  Security: "Segurança",
  "Alias address": "Endereço do alias",
  Passkeys: "Passkeys",
  "passkey.reference": "Somente referência — cadastre uma passkey nova neste site",
  Generate: "Gerar",
  Length: "Tamanho",
  Words: "Palavras",
  Uppercase: "Maiúsculas",
  Lowercase: "Minúsculas",
  Digits: "Números",
  Symbols: "Símbolos",
  "Avoid ambiguous characters": "Evitar caracteres ambíguos",
  Passphrase: "Frase-senha",
  "Random password": "Senha aleatória",
  Separator: "Separador",
  Capitalize: "Iniciais maiúsculas",
  "Include a number": "Incluir um número",
  "bits of entropy": "bits de entropia",
  "Use this password": "Usar esta senha",
  "import.title": "Importar de outro gerenciador",
  "import.explain":
    "Tudo é lido e criptografado neste navegador antes de ir para o servidor. Suporta Proton Pass (ZIP, ZIP criptografado com PGP, JSON ou CSV), Bitwarden (JSON sem criptografia) e CSV de navegadores.",
  "Choose file": "Escolher arquivo",
  "Export passphrase": "Senha da exportação",
  "This export is encrypted. Enter the passphrase you chose when exporting.":
    "Esta exportação é criptografada. Digite a senha que você escolheu ao exportar.",
  "Keep the original vaults": "Manter os cofres originais",
  "Put everything in": "Colocar tudo em",
  "Import {n} items": "Importar {n} itens",
  "Imported {n} items": "{n} itens importados",
  items: "itens",
  vaults: "cofres",
  "in trash": "na lixeira",
  Warnings: "Avisos",
  Devices: "Dispositivos",
  "This device": "Este dispositivo",
  Revoke: "Revogar",
  "Last seen": "Visto por último",
  Activity: "Atividade",
  "Family & invites": "Família e convites",
  "Invite someone": "Convidar alguém",
  Role: "Papel",
  member: "membro",
  admin: "administrador",
  owner: "dono",
  "Create invite": "Criar convite",
  "invite.share": "Envie este link para a pessoa (vale 7 dias, uso único). O código só aparece agora.",
  People: "Pessoas",
  Disable: "Desativar",
  Enable: "Ativar",
  Account: "Conta",
  "Your fingerprint": "Sua fingerprint",
  "fingerprint.explain": "Compare estes números pessoalmente com quem compartilha cofres com você.",
  "Log out of this device": "Sair deste dispositivo",
  "Auto-lock after": "Bloquear automaticamente após",
  minutes: "minutos",
  Language: "Idioma",
  Weak: "Fraca",
  Reused: "Reutilizada",
  Breached: "Vazada",
  "Check breaches": "Verificar vazamentos",
  "health.explain":
    "A verificação de vazamentos envia apenas os 5 primeiros caracteres do hash SHA-1 de cada senha para o Have I Been Pwned (k-anonimato). Nenhuma senha sai deste dispositivo.",
  "All good": "Tudo certo",
  "seen {n} times in breaches": "vista {n} vezes em vazamentos",
  "used in {n} items": "usada em {n} itens",
  "Offline — showing cached data": "Offline — mostrando dados em cache",
  "Session ended. Log in again.": "Sessão encerrada. Entre novamente.",
  "This item changed on another device. Your view was refreshed; please review and save again.":
    "Este item mudou em outro dispositivo. A tela foi atualizada; revise e salve de novo.",
  "Passwords do not match": "As senhas não coincidem",
  "Use at least 12 characters": "Use pelo menos 12 caracteres",
  "Integrity warning": "Aviso de integridade",
  "integrity.explain":
    "Alguns itens recebidos do servidor não passaram na verificação criptográfica e foram ignorados. Se isso se repetir, o servidor pode estar comprometido.",
  Never: "Nunca",
  Created: "Criado",
  Updated: "Atualizado",
  Back: "Voltar",
  "E-mail aliases": "Aliases de e-mail",
  "aliases.explain":
    "Use um endereço diferente em cada site. As mensagens chegam no seu e-mail; desative um alias quando ele começar a receber spam e o remetente recebe um erro de entrega.",
  "aliases.disabled":
    "Os aliases não estão ativados neste servidor. O administrador precisa configurar ALIAS_DOMAIN e o Email Routing da Cloudflare (veja docs/self-host.md).",
  "alias.deleteWarn": "Mensagens para este endereço passarão a ser recusadas.",
  "Random alias": "Alias aleatório",
  or: "ou",
  "prefix, e.g. netflix": "prefixo, ex.: netflix",
  Create: "Criar",
  "Where will you use it? (encrypted note)": "Onde vai usar? (nota criptografada)",
  forwarded: "encaminhadas",
  blocked: "bloqueadas",
  "No aliases yet": "Nenhum alias ainda",
  Export: "Exportar",
  "export.explain":
    "Baixe uma cópia de tudo o que você pode ler. O arquivo criptografado pode ser reimportado em qualquer servidor PaoPass com a senha que você escolher.",
  "export.plainWarn": "O arquivo JSON terá todas as suas senhas em texto puro. Continuar?",
  "Export password (min. 8)": "Senha da exportação (mín. 8)",
  "Download encrypted export": "Baixar exportação criptografada",
  "Unencrypted JSON": "JSON sem criptografia",
  "Two-factor code": "Código de dois fatores",
  "2fa.prompt": "Este é um dispositivo novo. Digite o código do seu app autenticador ou um código de recuperação.",
  "Invalid code": "Código inválido",
  "Two-factor authentication": "Autenticação de dois fatores",
  "2fa.explain": "Exige um código do seu app autenticador sempre que um dispositivo novo entrar na sua conta.",
  Enabled: "Ativada",
  "2fa.scan": "Escaneie com seu app autenticador (ou digite o segredo) e confirme com o código de 6 dígitos.",
  Confirm: "Confirmar",
  "2fa.recovery": "Guarde estes códigos de recuperação. Cada um funciona uma vez se você perder o autenticador.",
  "Download codes": "Baixar códigos",
  Done: "Concluído",
  "recovery codes left": "códigos de recuperação restantes",
  "Code to disable": "Código para desativar",
  Share: "Compartilhar",
  "share.personal": "O cofre Pessoal não pode ser compartilhado. Crie um cofre novo (ex.: Família) e mova os itens para ele.",
  "share.explain":
    "Cada pessoa recebe a chave do cofre criptografada só para ela. Ao remover alguém, a chave do cofre é trocada automaticamente.",
  "share.removeWarn": "Remover {email}? A chave do cofre será trocada. Troque também as senhas que essa pessoa já viu.",
  Remove: "Remover",
  "Add someone": "Adicionar alguém",
  "share.nobody": "Todas as pessoas deste servidor já estão neste cofre. Convide mais gente em Configurações.",
  "share.compare":
    "Confirme com {email} (pessoalmente ou por ligação) que o número de segurança abaixo é o mesmo que aparece em Configurações → Conta na tela dessa pessoa.",
  "share.compared": "Os números são iguais",
  write: "edição",
  "New recovery key": "Nova chave de recuperação",
  "send.explain":
    "Compartilhe um texto (senha do Wi-Fi, código, documento) por um link que expira. A chave fica só no link; o servidor guarda apenas o conteúdo criptografado.",
  Text: "Texto",
  Attachments: "Anexos",
  "Choose a vault in the sidebar first.": "Escolha um cofre na barra lateral primeiro.",
  "Attach file": "Anexar arquivo",
  Download: "Baixar",
  "Expires in": "Expira em",
  "Max views": "Máx. de visualizações",
  "Password (optional)": "Senha (opcional)",
  "Create link": "Criar link",
  "send.linkNote": "Copie agora: o link completo não é guardado em lugar nenhum. Envie a senha (se houver) por outro canal.",
  expires: "expira",
  "Wrong password": "Senha incorreta",
  "This link is damaged or the password is wrong.": "Este link está danificado ou a senha está errada.",
  "This link is incomplete.": "Este link está incompleto.",
  "This link has expired or was already used.": "Este link expirou ou já foi usado.",
  "send.reveal":
    "Alguém compartilhou um conteúdo com você pelo PaoPass. Ele será descriptografado neste navegador. Abrir conta uma visualização.",
  Reveal: "Revelar",
  "{n} views left": "{n} visualizações restantes",
  "This was the last view.": "Esta foi a última visualização.",
  "kit.recoveryHint":
    "Recomendado: crie também uma chave de recuperação em Configurações → Kit de Recuperação. Ela permite redefinir a senha mestra se você esquecer.",
  "Forgot your master password?": "Esqueceu a senha mestra?",
  "Recover your account": "Recuperar a conta",
  "recover.explain":
    "Use a chave de recuperação (PPR1-…) do seu Kit. Você vai definir uma nova senha mestra e receber uma nova Secret Key; os outros dispositivos serão desconectados. Seus dados continuam intactos.",
  "Recovery key": "Chave de recuperação",
  "New master password": "Nova senha mestra",
  Recover: "Recuperar",
  "Invalid e-mail or recovery key": "E-mail ou chave de recuperação inválidos",
  "Recovery Kit": "Kit de Recuperação",
  "recovery.explain":
    "Uma chave impressa que redefine a senha mestra sem perder dados. O servidor nunca a vê. Guarde-a separada do Kit de Emergência; ela funciona uma vez e é trocada ao ser usada.",
  "Create recovery key": "Criar chave de recuperação",
  "Replace recovery key": "Trocar chave de recuperação",
  read: "leitura",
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
  "aliases.disabled":
    "Aliases are not enabled on this server. The admin must set ALIAS_DOMAIN and Cloudflare Email Routing (see docs/self-host.md).",
  "alias.deleteWarn": "Mail to this address will be rejected from now on.",
  "export.explain":
    "Download a copy of everything you can read. The encrypted file can be re-imported into any PaoPass server with the password you choose.",
  "export.plainWarn": "The JSON file will contain all your passwords in plain text. Continue?",
  "send.explain":
    "Share a piece of text (Wi-Fi password, code, document) through a link that expires. The key lives only in the link; the server stores only ciphertext.",
  "send.linkNote": "Copy it now: the full link isn't stored anywhere. Send the password (if any) through a different channel.",
  "send.reveal": "Someone shared something with you through PaoPass. It will be decrypted in this browser. Opening it uses one view.",
  "kit.recoveryHint":
    "Recommended: also create a recovery key in Settings → Recovery Kit. It lets you reset the master password if you forget it.",
  "recover.explain":
    "Use the recovery key (PPR1-…) from your kit. You'll choose a new master password and get a new Secret Key; other devices are signed out. Your data stays intact.",
  "recovery.explain":
    "A printed key that resets the master password without losing data. The server never sees it. Keep it apart from the Emergency Kit; it works once and is replaced when used.",
  "2fa.prompt": "This is a new device. Enter the code from your authenticator app or a recovery code.",
  "2fa.explain": "Require a code from your authenticator app whenever a new device signs in to your account.",
  "2fa.scan": "Scan with your authenticator app (or type the secret) and confirm with the 6-digit code.",
  "2fa.recovery": "Store these recovery codes. Each works once if you lose your authenticator.",
  "share.personal": "The Personal vault can't be shared. Create a new vault (e.g. Family) and move items into it.",
  "share.explain": "Each person gets the vault key encrypted just for them. Removing someone rotates the vault key automatically.",
  "share.removeWarn": "Remove {email}? The vault key will be rotated. Also change any passwords they have already seen.",
  "share.nobody": "Everyone on this server is already in this vault. Invite more people in Settings.",
  "share.compare":
    "Confirm with {email} (in person or on a call) that the safety number below matches the one in Settings → Account on their screen.",
  "share.compared": "The numbers match",
  "integrity.explain":
    "Some items from the server failed cryptographic verification and were ignored. If this keeps happening, the server may be compromised.",
};

export function fmtDate(ms: number | null | undefined): string {
  if (!ms) return t("Never");
  return new Date(ms).toLocaleString(lang === "pt" ? "pt-BR" : undefined, { dateStyle: "medium", timeStyle: "short" });
}
