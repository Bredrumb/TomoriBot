---
title: "Geração de Imagens"
sidebar:
  order: 1
---

TomoriBot pode gerar imagens a partir de uma descrição ou editar uma imagem de referência. Peça a ela no chat ou use
`/generate image`. Para geração manual com o [NovelAI](/features/integrations/novelai/#image-generation), use `/novelai generate image`.

:::tip
Se um pedido no chat não gerar uma imagem, experimente `Escrever meu próprio prompt` em
`/generate image`. Essa opção chama o modelo de imagem diretamente, mesmo quando o modelo de
chat não consegue usar ferramentas.
:::

Em `Desenhar o que está acontecendo agora`, use `persona` para escolher quem planeja e publica a
imagem. Se deixar o campo em branco, a persona principal publica a imagem. Se você não puder usá-la
nesse canal, a TomoriBot escolhe a primeira persona disponível. A opção `Escrever meu próprio prompt`
ignora `persona`.

## O Que Ela Pode Fazer

- **Texto para imagem**: gera uma imagem a partir de uma descrição.
- **Imagem para imagem**: edite ou remodele uma imagem existente.
- **Inpainting**: redesenhe uma região específica enquanto mantém o resto.
- **Pintura adicional**: estenda a tela além da moldura original.
- **Proporções personalizáveis**.
- **Imagens de referência**: utilize anexos de mensagens, figurinhas, emojis ou avatares de usuários e personas. Mencione um usuário ou persona para obter seu avatar como referência.

O parâmetro opcional `model` escolhe um modelo para esta imagem sem alterar seus padrões.
O preenchimento automático inclui modelos compatíveis dos provedores salvos do seu servidor e dos seus provedores pessoais;
entradas pessoais mostram `(via provedor pessoal)`. Deixe em branco para usar o modelo habitual. No modo Auto,
isso seleciona o modelo de imagem enquanto o modelo que planeja o prompt permanece o mesmo.

Defina `nsfw` como `true` para ocultar a imagem gerada atrás de um spoiler do Discord, em qualquer um dos modos. Isso apenas
altera como o Discord exibe a imagem; não altera a geração nem os filtros de conteúdo do provedor.

Os modos de edição disponíveis dependem do back-end ativo. Trabalho de texto para imagem e imagem para imagem em provedores de nuvem (Google, Vertex, OpenRouter). Inpainting e outpainting são suportados por endpoints personalizados locais [ComfyUI](/pt-BR/self-hosting/local-endpoints/setup-comfyui/) e dependem dos recursos declarados desse endpoint. Os modos que sua configuração não suporta são ocultados automaticamente do modelo.

Quando ela gera uma imagem, ela combina as tags de aparência da sua persona com tags positivas e negativas de todo o servidor (quando houver suporte). O resultado chega como uma galeria de mídia Discord com detalhes de geração, incluindo quaisquer usuários ou personas referenciados.

## Personalização de Tags
<!-- anchor: tag-customization -->

Cada fonte de tag pode ser editada no local com um modal pré-preenchido:

- **`/config` > `Persona` > `Detalhes de Geração de Imagem`**: tags `Aparência Física` da persona selecionada (sua aparência). Requer a permissão Gerenciar Servidor.
- **`/personal config`**: suas próprias tags de aparência, aplicadas sempre que uma geração de imagem fizer referência a você. Acompanha você em todos os servidores (consulte [Personalização](/pt-BR/features/knowledge/personalization/)).
- **`/config` > `Modelos` > `Padrões de Geração de Imagem`**: use `Editar Positivas` e `Editar Negativas` para definir tags padrão adicionadas ou excluídas de cada geração. Tags negativas só se aplicam quando o back-end oferece suporte a prompts negativos. O envio de uma caixa vazia redefine os padrões integrados.

Por padrão, a TomoriBot tenta ilustrar os gestos de brincadeira no chat e em `/reward` e
`/punish`. Defina `generate_image` como `false` no comando para pular a imagem, inclusive quando
uma persona retribuir o gesto. Cada interação tem no máximo uma imagem. Se o primeiro gesto vier
sem imagem e você tiver mantido as imagens ativadas, a primeira resposta pode incluir uma.
Um novo comando inicia outra interação.

- Abra `/providers` ou `/personal providers` e escolha `Alterar modelo de imagem padrão`.
  A opção `Automático` usa o modelo que você ativou por último entre os que geram imagens a partir de texto.
- Em `/config` > `Modelos` > `Padrões de Geração de Imagem`, escolha `Alterar estilo padrão`.
  Para trocar o estilo em um único gesto, busque pelo nome ou pela finalidade em `style_snippet`.

Para reduzir o consumo no provedor, a TomoriBot pede imagens menores para os gestos quando o modelo
permite. Cada imagem gerada com a chave do servidor consome uma unidade da sua cota de imagens.
Essas configurações valem só para gestos. As outras imagens mantêm o modelo, o estilo e o tamanho
habituais.

A TomoriBot desenha os dois participantes em uma imagem horizontal e varia a pose, os objetos e
as expressões. Por exemplo, em `/punish bonk`, ela pode usar um martelo de brinquedo, um martelo
de aço ou uma marreta de madeira. Em `/reward feed` e nos gestos de oferecer comida no chat, ela
desenha apenas a comida em uma imagem quadrada só quando os dois participantes ficariam sem rosto.

Se você não tiver tags de aparência nem uma referência de personagem que ela possa usar, a TomoriBot
pode enviar seu avatar do servidor a um provedor de imagens compatível. Se você não tiver definido um
avatar no servidor, ela usa seu avatar global do Discord. Com o nível de privacidade `Completo`,
ela ignora os dois. Para diferenciar a aparência dos personagens, o NovelAI usa uma descrição em
texto para cada um.

Se alguém ainda aparecer como uma figura sem rosto, pressione `Quem é ESSA figura?` abaixo da
imagem para encontrar as configurações de aparência correspondentes.

Se quem enviou o gesto informou um motivo, qualquer pessoa que veja o gesto pode pressionar
`Motivo` para ler a justificativa por até 30 dias, mesmo sem imagem.

Se a imagem falhar, a TomoriBot ainda publica o gesto. Pressione `Erro na imagem` para receber
uma explicação privada. Os detalhes ficam disponíveis por até 15 minutos. Se o provedor enviou
mais informações e você usou sua própria chave, pressione `Mostrar erro completo` para ler os
detalhes. Se a chave for do servidor, você precisa da permissão `Gerenciar servidor`.

## Estilos salvos
<!-- anchor: style-snippets -->

Nos dois modos de `/generate image`, use `style_snippet` para buscar estilos salvos por nome ou
finalidade. Escolha um e descreva a cena. Com `Escrever meu próprio prompt`, a TomoriBot aplica
o trecho de estilo diretamente ao seu prompt.

No chat, você pode pedir "Desenhe uma estação tranquila no estilo Tarde de chuva." A TomoriBot
também pode escolher um estilo pela descrição no chat ou quando você deixa `style_snippet` em
branco no modo automático. Nos dois casos, ela acrescenta o trecho às tags positivas padrão do servidor.

Quem tem a permissão Gerenciar Servidor pode salvar até 24 estilos em `/config` > `Modelos` >
`Padrões de Geração de Imagem`. Qualquer pessoa no servidor pode usá-los. TomoriBot preserva as
maiúsculas e minúsculas do nome, mas reconhece `Tarde de chuva` e `tarde de chuva` como o mesmo estilo.

O modelo de chat vê o nome e a finalidade de cada estilo. O provedor de imagens recebe as tags ou
o texto do estilo escolhido. Quem tem a permissão Gerenciar Servidor pode ler o texto completo no
editor e nos arquivos de configuração exportados.

## Busca de Tags
<!-- anchor: tag-lookup -->

Com a **Busca no Danbooru** ativada (`/config` > Plugins > Ferramentas Disponíveis), ela pode consultar a tag exata e o traje de um personagem antes de desenhar, para que "minha OC com o traje da Ryza" vista a roupa da Ryza na sua OC. Consulte [Busca de Tags no Danbooru](/features/capabilities/tools-and-extensions/danbooru/).

Ela busca tags de forma mais confiável com a predefinição de prompt do sistema `Default + Image Generation Expert` (`/config` > Comportamento > Comportamento Geral), que também a orienta sobre como ordenar as tags de anime e quando escrever em prosa. O `/generate image` no modo Auto também pode buscar tags.

## Configuração

1. Configure um modelo de imagem com `/config` > `Modelos` > `Trocar Modelos`.
2. Ative `Geração de Imagens` em `/config` > `Plugins` > `Ferramentas Disponíveis`.
3. Pergunte a ela no chat ou execute `/generate image`.

## Suporte de Provedores

A geração de imagem nativa está disponível em Google, Vertex AI, Vertex AI Express, OpenRouter, Z.ai, NVIDIA NIM e NovelAI (estilo anime). Para ver a matriz completa de provedores, consulte [Provedores e Modelos](/pt-BR/features/setup-administration/providers-and-models/#supported-providers).

Para geração local em seu próprio hardware via ComfyUI, consulte [Configuração: ComfyUI](/pt-BR/self-hosting/local-endpoints/setup-comfyui/).
