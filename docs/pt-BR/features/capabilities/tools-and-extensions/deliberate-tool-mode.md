---
title: "Modo de Ferramenta Deliberada"
sidebar:
  order: 4
---

O Modo de Ferramenta Deliberada é experimental. Ele mostra ferramentas de tarefas ao modelo apenas quando uma mensagem parece precisar delas. Isso reduz o tamanho do prompt e pode ajudar modelos locais ou menores a responder mais rápido. O modelo ainda decide se usa uma ferramenta disponível.

## Como funcionam os gatilhos

A TomoriBot usa palavras-chave e padrões de expressões regulares para identificar pedidos comuns, como pesquisar na web, definir lembretes e gerar imagens. A correspondência é feita por melhor esforço: uma frase desconhecida pode não disponibilizar a ferramenta certa. Pedidos de acompanhamento reconhecidos, como “faça isso de novo”, podem reutilizar um pedido recente de ferramenta.

Por exemplo, estas mensagens podem disponibilizar as ferramentas correspondentes:

```text
Search the web for local events.     → pesquisa na web
Generate an image of a red panda.   → geração de imagem
Do that again, but with a hat.      → continuação de pedido recente
```

Os padrões procuram palavras em vez de compreender o pedido. Por exemplo, um pedido de imagem pode corresponder a este padrão, que procura uma ação seguida de uma palavra relacionada a imagens:

```regex
\b(generate|create|make|draw)\b.*\b(image|picture|photo|pic|img)\b
```

Ela também verifica anexos e links na mensagem que acionou a resposta ou na mensagem à qual ela responde. Mídias em outras partes da conversa não acionam a ferramenta de leitura. Os gatilhos de todos os idiomas compatíveis são verificados independentemente do idioma configurado.

A seleção de figurinhas pode continuar disponível para respostas espontâneas, e a memória de curto prazo pode ser atualizada sem um pedido. As permissões e restrições normais continuam em vigor.

## Configurações

Quem gerencia o servidor pode ativar o modo e adicionar gatilhos personalizados em `/config` > `Comportamento` > `Comportamento Experimental`. Usuários podem substituir o modo para si em `/personal config`.

Para que a TomoriBot possa escolher uma habilidade, abra `/skills manage`, selecione a habilidade e clique em `Editar habilidade`. Preencha o campo `Quando usar`. No Modo de Ferramenta Deliberada, peça "Execute a habilidade Me põe a par" ou adicione um gatilho como "me põe a par" em `Habilidades do servidor`. Você também pode escolher uma habilidade diretamente com `/skill`, sem definir um gatilho.

:::tip
Se uma frase que você usa com frequência não acionar uma ferramenta, adicione-a como gatilho personalizado. Um `*` no final de uma frase literal corresponde a palavras que começam com ela: `remind*` corresponde a `reminder` e `reminding`. Gatilhos personalizados também podem usar expressões regulares.
:::

Se um canal de log estiver configurado, chamadas de ferramenta bem-sucedidas incluem o gatilho que disponibilizou a ferramenta.
