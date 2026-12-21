---
title: "Geração de Vídeos"
sidebar:
  order: 2
---

A TomoriBot pode gerar vídeos curtos a partir de uma descrição ou animar uma imagem. Peça no chat ou use `/generate video`. Para transformar uma imagem em vídeo, ela usa a primeira imagem da mensagem referenciada como quadro inicial. Modelos compatíveis também podem usá-la como quadro final para criar um loop.

O suporte a imagens e loops depende do modelo selecionado. A geração de vídeo pode demorar; a TomoriBot publica o resultado quando o provedor termina. A opção `nsfw` oculta o resultado atrás de um spoiler do Discord sem alterar os filtros de conteúdo do provedor.

:::tip
Vídeos maiores que 25 MB não podem ser publicados. Se um clipe ultrapassar o limite, tente gerar um mais curto.
:::

## Configuração e provedores

Selecione um modelo de vídeo em `/config` > `Modelos` > `Trocar Modelos` e ative `Geração de Vídeos` em `/config` > `Plugins` > `Ferramentas Disponíveis`. Google, OpenRouter e Z.ai oferecem suporte à geração de vídeo; consulte [Provedores e Modelos](/features/setup-administration/providers-and-models/#supported-providers). Para geração local, veja [Configuração: ComfyUI](/self-hosting/local-endpoints/setup-comfyui/).
