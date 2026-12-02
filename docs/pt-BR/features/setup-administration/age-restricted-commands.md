---
title: "Comandos com Restrição de Idade"
sidebar:
  order: 3
---

A TomoriBot mantém sua categoria de comandos `/nsfw` somente para adultos atrás da restrição de idade integrada do Discord,
oculta até você optar por participar. Esta página explica como acessá-la e onde ela funciona.

A TomoriBot não adiciona um filtro de conteúdo ao chat, às imagens ou aos vídeos gerados. O que pode ser gerado depende do provedor e do modelo. A geração de imagens e vídeos também depende das configurações de capacidades do servidor e não é restringida pela categoria `/nsfw`. Outros recursos podem ter suas próprias restrições, como a [pesquisa do Danbooru](/features/capabilities/tools-and-extensions/danbooru/).

## Ativando Comandos com Restrição de Idade

1. Em Discord, abra `User Settings` > `Privacy & Safety`.
2. Ative `Allow access to age-restricted commands in apps`. Você deve ter 18 anos ou mais.
3. Execute comandos com restrição de idade em canais marcados como `Age-Restricted Channel`. Para marcar um canal, clique com o botão direito nele, selecione `Edit Channel` e ative `Age-Restricted Channel` (requer permissão para gerenciar canais).

Se um comando for restrito e o canal não estiver marcado com restrição de idade, Discord não exibirá nem permitirá a execução do comando.

:::tip
Por padrão, `/nsfw` é restrito a gerentes e também inclui os comandos de personas NSFW. `/nsfw persona default` lista as predefinições NSFW e `/nsfw persona import` aceita uma persona marcada como NSFW; os comandos comuns de `/persona` as ocultam ou rejeitam.
:::

## O Que Está Restrito

- **Configurações de conteúdo NSFW**: `/nsfw jailbreaks` ativa/desativa contornos para filtros de conteúdo
  excessivamente rígidos do provedor. Veja
  [Ajuste de Comportamento](/pt-BR/features/chatting-personality/behavior-tweaking/#saída-sem-censura).

Conteúdo com restrição de idade é apenas para usuários adultos; use com responsabilidade e siga as
[Diretrizes da Comunidade](https://discord.com/guidelines) do Discord. Em `/help`, escolha `Comportamento`, depois `Comandos Restritos por Idade`, para o mesmo
guia no Discord.
