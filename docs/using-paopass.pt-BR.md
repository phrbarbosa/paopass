# Sua conta PaoPass em cinco minutos

Para quem usa o PaoPass na família. Aqui, **administrador** é quem cuida do servidor.
[In English](using-paopass.md).

## O que você guarda, e onde

| O quê                  | Onde                                                    | Se perder                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Senha mestra**       | só na sua cabeça                                        | Use o Kit de Recuperação (abaixo). Ninguém mais consegue trocá-la, nem o administrador.                                                                                                          |
| **Kit de Emergência**  | impresso, em casa (tem a sua Secret Key)                | Um aparelho em que você ainda está conectado gera um código de configuração que contém a sua Secret Key (Configurações → Segurança → Adicionar dispositivo); imprima e guarde onde estava o kit. |
| **Kit de Recuperação** | impresso, em outro lugar que não o do Kit de Emergência | Faça um novo em Configurações → Segurança → Kit de Recuperação enquanto ainda consegue entrar.                                                                                                   |

Se você esquecer a senha mestra e não tiver um Kit de Recuperação, ninguém consegue abrir o seu
cofre, nem o administrador. É de propósito: é isso que o protege se o servidor for roubado.

## No dia a dia

- No computador, use a **extensão do navegador**: clique nela numa página de login e escolha
  **Preencher**, ou aperte **Ctrl+Shift+L**. O código dela não vem do servidor, por isso é o jeito
  mais seguro. Instale pela página do seu próprio servidor, `https://<seu servidor>/extension`
  (também em **Extensão do navegador**, no menu lateral e em Configurações). No Firefox é um
  clique, e ela se atualiza sozinha. No Chrome e no Edge ela é carregada de uma pasta
  (**Carregar sem compactação**, a página mostra os passos); para atualizar, substitua o conteúdo
  dessa pasta e clique em **Recarregar**. Nessa página, **Gerar um código de configuração para a
  extensão** dá um código para colar no campo Secret Key da extensão, e você digita só a senha
  mestra.
- O que você muda no cofre web chega à extensão sozinho, em segundos, enquanto ela está
  desbloqueada. O botão de setas no rodapé da extensão sincroniza na hora e mostra a hora da última
  atualização.
- Códigos de dois fatores: **Autenticador** (menu lateral no cofre web, a aba ao lado de
  **Logins** na extensão) mostra todos os códigos do cofre, como um app autenticador, cada um com
  botão de copiar. A estrela fixa um código no topo, em todos os aparelhos. **Abrir primeiro** faz
  dela a tela que aparece ao desbloquear, naquele aparelho.
- No celular, abra o cofre na web (dá para instalar como app), copie a senha e cole.
- Para limpar vários logins de uma vez: busque, toque em **Selecionar**, marque os itens (ou
  **Todos**) e escolha **Mover para a lixeira**. Dá para **Desfazer** na hora ou restaurar da lixeira
  por 30 dias.
- Cansou de digitar a senha mestra? Ligue **Desbloquear com PIN** (Configurações → Segurança no
  cofre web, Configurações na extensão; cada um tem o próprio PIN). Precisa de internet, e 5 PINs
  errados o apagam; depois disso a senha mestra desbloqueia como antes.
- Quando a extensão sugerir um login "com nome parecido", **olhe a barra de endereço antes**.
  Sites falsos copiam o nome dos verdadeiros. O PaoPass nunca preenche uma sugestão sozinho e
  sempre pergunta antes de ligar um login a um site novo.

## Cofres da família

Um cofre que alguém compartilhou com você aparece como **Não verificado** em cada aparelho novo,
até você comparar os números de segurança com essa pessoa: você vê e preenche os logins, mas não
salva nada nele. Abra o cofre, escolha **Comparar números de segurança** e ligue para a pessoa:
ela lê o número dela na extensão do PaoPass (Configurações → Seu número de segurança) ou, se não
usa a extensão, no cofre web (Configurações → Conta). Se for igual, marque **Os números são iguais**. Se
for diferente, não salve nada ali e avise o administrador: o servidor pode ter sido alterado. O
link de convite com que você criou a conta já confirma quem convidou você, nesse primeiro
aparelho. Sair da conta num aparelho faz ele esquecer as confirmações. Se a extensão do navegador
não conseguir salvar uma senha nova num cofre assim, escolha **Salvar no meu cofre pessoal** para
não perdê-la enquanto combina a ligação; uma senha que ainda estiver esperando quando você
confirmar a pessoa é salva sozinha.

A extensão do navegador conta como outro aparelho. Mesmo que você já tenha confirmado no cofre na
web, o popup dela mostra **Verificar cofres compartilhados**: abra, peça para a pessoa ler o
número dela (de preferência na extensão dela, Configurações → **Seu número de segurança**), marque
**Os números são iguais** e aperte **Confirmar**. Se for diferente, aperte **Não são iguais**. Se a
extensão ainda não puder salvar ali uma senha que você trocou, escolha **Salvar no meu cofre
pessoal** para ela não se perder.

## Celular ou computador novo

Num aparelho em que você já entrou: **Configurações → Segurança → Adicionar dispositivo**. Aparece
um código (`PPS1-…`) e um QR code com o servidor, o e-mail e a Secret Key. Cole ou escaneie no
aparelho novo, ou na extensão, e digite a senha mestra.

## Esqueceu a senha mestra

Na tela de entrar ou de desbloquear do cofre na web, **Esqueceu a senha mestra?** pede a chave de recuperação
(`PPR1-…`) do Kit de Recuperação. Você escolhe uma senha mestra nova e recebe uma Secret Key nova
(imprima o Kit de Emergência novo); os outros aparelhos saem da conta e a entrada em dois fatores
é desligada, então configure de novo. Seus dados continuam lá.

## O que o administrador vê e não vê

- **Não vê**: suas senhas, notas, cartões, arquivos, nem o nome dos seus itens. Tudo é cifrado no
  seu aparelho antes de sair dele.
- **Vê**: seu e-mail, quantos itens e arquivos você tem, o tamanho deles e quando mudaram, de quais
  cofres compartilhados você participa, seus aliases de e-mail, os nomes dos seus aparelhos, e o
  IP, o país e o navegador de cada entrada.
- **Pode** desativar ou apagar sua conta a qualquer momento. A sua exportação criptografada é o
  que garante que as senhas continuam suas: faça uma de vez em quando.
- **Poderia, alterando o servidor**, mudar o código do cofre na web e capturar o que você digita
  ali. Um servidor alterado não consegue fazer isso na extensão, porque o código dela não vem do
  servidor. Quem gera a extensão que o seu servidor distribui (o administrador, que pede à Mozilla
  para assinar a do Firefox) recebe a mesma confiança. Um servidor alterado não consegue mudar uma
  extensão que você já instalou (consegue segurar uma atualização), mas um zip ou `.xpi` baixado
  dele depois é só o que o servidor entrega: instale de um servidor de que você não tem motivo para
  desconfiar, ou peça ao administrador para comparar o SHA-256 daquela página com a versão que ele
  mesmo gerou. Você confia isso ao administrador, assim como confia que ele mantenha o servidor no
  ar.

## Leve seus dados com você

**Configurações → Importar e exportar**:

- **Baixar exportação criptografada** (`.ppx`): todos os itens que você pode ler, inclusive a
  Lixeira, e seus arquivos anexos até 100 MiB no total (deixe **Incluir arquivos anexos** marcado;
  arquivos maiores, baixe em cada item). Não entram: Sends, o registro de atividades e as
  configurações da conta. Arquivos de cofres de outras pessoas que não puderem ser baixados ficam
  de fora e aparecem listados depois da exportação. Fica protegida por uma senha que você escolhe
  e dá para importar em qualquer servidor PaoPass; alguém técnico também consegue abri-la sem
  servidor nenhum (`decrypt-export`, no código-fonte).
- **Exportar para outro gerenciador de senhas**: um arquivo no formato do Bitwarden, que o
  Bitwarden e o KeePassXC importam (o Proton Pass aproveita os logins e as notas). Ele não leva os
  anexos e não é criptografado: apague depois de usar.

Toda exportação pede a sua senha mestra antes.

De vez em quando, faça uma exportação criptografada, guarde num pendrive junto com o Kit de
Emergência e anote a senha da exportação no kit.

## E-mails de segurança

O PaoPass manda e-mail quando acontece algo importante (um aparelho novo, um Kit de Recuperação
usado, uma sessão possivelmente roubada). Se você nunca recebeu nenhum, peça ao administrador para
conferir se o seu endereço está verificado no Cloudflare.
