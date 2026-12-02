---
title: "Rolagem de dados"
sidebar:
  order: 5
---

Use `/roll` para jogos de mesa e RPG ou peça à TomoriBot para rolar dados durante uma conversa. O comando aceita notação como `3d4`, `d20` e `2d6+3`, incluindo vantagem e desvantagem para um único d20.

A opção `visibility` controla quem recebe o resultado:

| Escolha | Visibilidade no canal | Contexto de chat do bot |
|---|---|---|
| `Público` (padrão) | Todos | Excluído |
| `Oculto` | Apenas quem rolou | Excluído |
| `Público + Bot` | Todos | Incluído no histórico recente |

`Público + Bot` não inicia uma resposta da IA. As pessoas ainda podem informar ao bot o resultado de uma rolagem não compartilhada.

Quem gerencia o servidor pode controlar se a TomoriBot rola dados em `Rolagem de dados`, em `/config` > `Plugins` > `Ferramentas Disponíveis`. Isso não afeta `/roll`. As rolagens dela são públicas e incluídas no contexto da conversa.
