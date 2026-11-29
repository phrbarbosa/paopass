# Sua conta PaoPass em cinco minutos

Para quem usa o PaoPass na família. Aqui, **administrador** é quem cuida do servidor.
[In English](using-paopass.md).

## O que você guarda, e onde

| O quê                  | Onde                                                    | Se perder                                                                                                               |
| ---------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Senha mestra**       | só na sua cabeça                                        | Use o Kit de Recuperação (abaixo). Ninguém mais consegue trocá-la, nem o administrador.                                 |
| **Kit de Emergência**  | impresso, em casa (tem a sua Secret Key)                | Qualquer aparelho em que você já entrou mostra a Secret Key de novo: Configurações → Segurança → Adicionar dispositivo. |
| **Kit de Recuperação** | impresso, em outro lugar que não o do Kit de Emergência | Faça um novo em Configurações → Segurança → Kit de Recuperação enquanto ainda consegue entrar.                          |

Sem a senha mestra, a Secret Key e um Kit de Recuperação, ninguém consegue abrir o seu cofre. É de
propósito: é isso que o protege se o servidor for roubado.

## No dia a dia

- No computador, use a **extensão do navegador**: clique nela numa página de login e escolha
  **Preencher**, ou aperte **Ctrl+Shift+L**. O código dela não vem do servidor, por isso é o jeito
  mais seguro.
- No celular, abra o cofre na web (dá para instalar como app), copie a senha e cole.
- Quando a extensão sugerir um login "com nome parecido", **olhe a barra de endereço antes**.
  Sites falsos copiam o nome dos verdadeiros. O PaoPass nunca preenche uma sugestão sozinho e
  pergunta antes de ligar um login a outro site.

## Celular ou computador novo

Num aparelho em que você já entrou: **Configurações → Segurança → Adicionar dispositivo**. Aparece
um código (`PPS1-…`) e um QR code com o servidor, o e-mail e a Secret Key. Cole ou escaneie no
aparelho novo, ou na extensão, e digite a senha mestra.

## Esqueceu a senha mestra

Na tela de entrar ou de desbloquear, **Esqueceu a senha mestra?** pede a chave de recuperação
(`PPR1-…`) do Kit de Recuperação. Você escolhe uma senha mestra nova e recebe uma Secret Key nova
(imprima o Kit de Emergência novo); os outros aparelhos saem da conta e a verificação em duas
etapas é desligada, então configure de novo. Seus dados continuam lá.

## O que o administrador vê e não vê

- **Não vê**: suas senhas, notas, cartões, arquivos, nem o nome dos seus itens. Tudo é cifrado no
  seu aparelho antes de sair dele.
- **Vê**: seu e-mail, quantos itens você tem e quando mudaram, de quais cofres compartilhados você
  participa, seus aliases de e-mail, e o IP e o navegador de cada entrada.
- **Poderia, alterando o servidor**, mudar o código do cofre na web e capturar o que você digita
  ali. A extensão não tem esse problema. Você confia isso ao administrador, assim como confia que
  ele mantenha o servidor no ar.

## Leve seus dados com você

**Configurações → Importar e exportar**:

- **Exportação cifrada** (`.ppx`): tudo, anexos incluídos, protegido por uma senha que você
  escolhe. Dá para importar em qualquer servidor PaoPass, ou abrir num computador sem servidor
  nenhum.
- **Exportar para outro gerenciador**: um arquivo que o Bitwarden, o Proton Pass e o KeePassXC
  importam. Ele não é cifrado: apague depois de usar.

De vez em quando, faça uma exportação cifrada e guarde junto com o Kit de Emergência.

## E-mails de segurança

O PaoPass manda e-mail quando acontece algo importante (um aparelho novo, um Kit de Recuperação
usado, uma sessão possivelmente roubada). Se você nunca recebeu nenhum, peça ao administrador para
conferir se o seu endereço está verificado no Cloudflare.
