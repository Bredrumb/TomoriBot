---
title: "Múltiplas Personas"
# Keyword-rich <title> targeting "AI companion Discord" queries; replaces
# Starlight's default "{title} | TomoriBot" for this page only. H1 and sidebar
# keep the plain title. The homepage title bets on "AI agent" + "roleplay";
# this page carries the "companion" keyword instead.
head:
  - tag: title
    content: "TomoriBot | AI Companions & Personas for Your Discord Server"
# Hand-written search snippet; overrides the auto-derived description from
# routeData.ts middleware.
description: "Execute múltiplos companheiros de IA em um servidor Discord. Personas personalizadas com seus próprios avatares, gatilhos e estilos de fala."
sidebar:
  order: 2
---

A personalidade da TomoriBot fica em uma persona: nome, avatar, traços, jeito de falar e comportamento. Você pode usar várias personas ao mesmo tempo, cada uma como um personagem distinto com suas próprias palavras-gatilho e avatar de webhook. Esta página explica o comportamento das personas. Para fatos e memórias, veja [Memória](/pt-BR/features/knowledge/memory/long-term-memory/).

## Criando uma Persona

- `/persona create`: construa uma persona personalizada do zero.
- `/persona generate`: faça com que a IA gere uma persona a partir de um prompt e uma imagem (requer um provedor que ofereça suporte a saída estruturada). Você também pode fornecer uma predefinição TomoriBot ou placa SillyTavern existente (consulte [Suporte SillyTavern](/pt-BR/features/integrations/sillytavern-support/)).
- `/persona default`: mude para um dos caracteres padrão integrados.
- `/persona export` e `/persona import`: faça backup ou compartilhe arquivos pessoais. A importação suporta a adição de um personagem como alter persona com seus próprios gatilhos e avatar de webhook.
- `/persona replace`: permite que um administrador do servidor substitua a definição de um personagem, preservando as memórias, o papel de persona principal ou alter e os canais atribuídos. Escolha um personagem integrado ou envie um cartão PNG ou JSON SFW. Exporte o personagem atual antes se quiser guardar suas configurações e sprites. Um cartão JSON mantém o avatar atual.
- `/persona remove`: exclua uma alter persona.

Ao substituir um personagem, o lorebook permanece como está, a menos que você escolha **Importar lorebook do cartão** ou **Limpar lorebook existente**. A opção **Importar lorebook do cartão** adiciona as entradas do cartão. Uma lista vazia limpa o lorebook atual. Leia a confirmação com atenção, pois as personas com a mesma linhagem de memória neste servidor compartilham o lorebook.

### Como transferir uma persona para outro servidor

Para manter o vínculo de uma persona personalizada com suas memórias, execute `/persona export`
no servidor de origem e importe o novo arquivo da TomoriBot no mesmo bot. Escolha preservar as
memórias ao importar. Se um cartão antigo não comprovar a identidade da persona, ela começa sem
memórias em servidores que nunca usaram o cartão.

O arquivo não contém memórias pessoais. Quem o receber pode usá-lo para trazer de volta a mesma
persona, que pode acessar suas memórias pessoais sobre quem conversa com ela em qualquer um dos
dois servidores. As memórias do servidor permanecem no servidor de origem.

## Personas alter

Por padrão, um servidor pode ter até 50 personas, contando a principal e até 49 alters.
Quem hospeda o bot pode mudar esse limite com `MAX_PERSONAS_PER_SERVER`. Mesmo no limite, você
pode substituir a persona principal. Para adicionar outro alter, primeiro remova um com `/persona remove`.

As personas alter permitem que vários personagens convivam em um servidor:

- Cada alter tem personalidade, palavras-gatilho e avatar de webhook próprios, então cada personagem publica com seu nome e imagem no mesmo canal.
- Um novo alter precisa de pelo menos uma palavra-gatilho que nenhuma outra persona use. Se todas as suas
  palavras-gatilho já estiverem em uso, o bot se recusa a adicioná-lo e informa qual persona já
  usa cada uma delas. Adicione uma nova palavra com a opção `triggers` de `/persona default` ou
  `/persona import`.
- Vários alters podem responder à mesma mensagem, até o limite definido em `/config` > `Comportamento` > `Comportamento de Gatilho`.
- Responder diretamente a uma mensagem de webhook continua a conversa com aquela persona.
- Adicione alters com `/persona import`, escolhendo a opção de alter, e gerencie-os com `/persona` e `/persona remove`.

Para detalhes sobre o direcionamento das respostas e a identidade dos webhooks, veja a [arquitetura de múltiplas personas](/en/architecture/subsystems/multi-persona/).

### Como escolher quem fala em uma cena

Em `/generate scene`, escolha duas personas diferentes com `persona_1` e `persona_2`. Use
`persona_3` para incluir uma terceira. Digite um nome para buscar entre as personas que você pode
usar nesse canal. No formulário, defina o número de rodadas e acrescente as instruções que quiser.
Em cada rodada, as personas falam na ordem que você escolheu.

## Moldando a Personalidade

Ajuste a aparência, a fala e o comportamento de uma persona através de `/config`. Em servidores, isso exige `Gerenciar Servidor`, incluindo ver ou editar atributos e diálogos de exemplo. Proprietários de DM podem configurar sua própria persona.

### Atributos
<!-- anchor: attributes -->

Abra `/config` > `Persona` > `Identidade e Personalidade` para definir traços de personalidade ou detalhes físicos (como `friendly`, `red hair` ou `ends sentences with *Nya~*`).

:::tip
Ao adicionar ou editar um atributo, marque `Atributo público` em `Visibilidade` para que outras personas
possam ver esse detalhe quando compartilharem uma conversa. Mantenha segredos como privados e marque detalhes
que outros personagens notariam, como aparência ou maneirismos, como públicos.
:::

### Diálogos de Exemplo
<!-- anchor: sample-dialogues -->

Abra `/config` > `Persona` > `Identidade e Personalidade` para ensinar seu estilo de falar por exemplo.
Use macros de nome para se referir à pessoa que acionou a resposta ou à persona ativa.
Consulte [Macros de Prompt](/features/prompt-macros/#names).

```text
{user}: What's your favorite hobby?
{bot}: Fufu~ I like knitting tiny clothes for tiny plushies~♥
```

Dicas para exemplos de diálogos eficazes:

- Escreva trocas naturais que mostrem em vez de contar.
- Demonstre o tom e o vocabulário que você deseja que ela use.
- Adicione variedade a vários exemplos para que ela generalize bem.

### Nome e Avatar

Abra `/config` > `Persona` > `Identidade e Personalidade` para definir como ela se chama e fazer upload de sua foto de perfil.

Para uma persona integrada personalizada, os gerentes de servidor podem escolher `Ressincronizar com predefinição` nesta página. A confirmação mostra quais prompts, atributos, diálogos de exemplo, avatares e sprites serão alterados. A ressincronização segue futuras atualizações da predefinição e descarta essas edições locais. Ela mantém o nome da persona, as palavras-gatilho, os hábitos de nomenclatura, as memórias, o histórico e outras configurações. Uma persona que já segue sua predefinição exibe `Sincronizada com predefinição`; personas personalizadas não têm botão de ressincronização.

Você também pode definir um prompt de sistema personalizado em `/config` > `Comportamento` > `Comportamento Geral`; consulte [Ajustes de comportamento](/pt-BR/features/chatting-personality/behavior-tweaking/).

### Hábitos de nomenclatura

Os gerentes de servidor podem abrir `/config` > `Persona` > `Hábitos de Nomenclatura` para definir como uma persona se dirige aos membros:

- Configure prefixos, sufixos e termos de endereço masculinos, femininos e neutros separados.
- Personas diferentes podem se dirigir ao mesmo usuário com títulos diferentes (como uma chamando-o de “Capitão” e outra chamando-o de “Senpai”).
- As substituições pessoais acompanham cada usuário nos servidores; consulte [Personalização](/pt-BR/features/knowledge/personalization/).

## Sprites (Avatares de Emoção)
<!-- anchor: sprites-emotion-avatars -->

Sprites são avatares alternativos para os quais uma persona muda durante uma conversa para refletir emoções (como `happy`, `mad` ou `embarrassed`).

Ao responder, ela escolhe o sprite que corresponde à sua emoção. Para usar um, ela inicia a linha de resposta com `PersonaName (label):`, e Discord entrega essa mensagem com o avatar do sprite correspondente. Se nenhum sprite couber, ela responde com seu avatar padrão.

Gerencie sprites em `/config` > `Persona` > Sprites (requer Gerenciar Servidor):

- **Adicionar ou substituir**: selecione a persona, forneça um rótulo, carregue uma imagem (PNG, JPG ou GIF) e, opcionalmente, escreva instruções de uso descrevendo quando exibi-la.
- **Editar**: atualize o rótulo, a imagem ou as instruções de um sprite existente.
- **Excluir**: remova sprites que você não deseja mais.
- **Exportar e importar**: compartilhe ou faça backup do pacote de sprites completo da persona como um arquivo.

A alternância `Salvar como Identidade` exibe o autor da mensagem como `Label (Persona)` em Discord, útil para caracteres com múltiplas formas.

Substituir o avatar de uma persona padrão limpa seus sprites integrados, porque eles representam o personagem original. Sprites que você mesmo adicionou permanecem intactos. A execução de `/persona default` restaura os sprites integrados.

## Escolha de Persona por Canal

Para escolher qual persona responderá a você em um canal específico sem alterar as configurações de todo o servidor, use o Destaque Pessoal; consulte [Personalização](/pt-BR/features/knowledge/personalization/#personal-spotlight).
