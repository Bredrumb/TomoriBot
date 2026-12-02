---
title: "Pesquisa na web e leitura de URLs"
sidebar:
  order: 2
---

A TomoriBot tenta os mecanismos de pesquisa na ordem abaixo e usa o primeiro resultado bem-sucedido. Ela ignora os mecanismos indisponíveis ou que não suportam a categoria solicitada e tenta o próximo se uma pesquisa falhar.

| Ordem | Mecanismo | Disponibilidade e cobertura |
|---|---|---|
| 1 | Brave | Exige uma chave de API do Brave configurada em `/providers`. Suporta pesquisas de texto, imagem, vídeo e notícias. |
| 2 | SearXNG | Servidor opcional de hospedagem própria. Suporta essas categorias, além de artigos acadêmicos, código, arquivos e música. |
| 3 | OpenRouter Search | Disponível em turnos do OpenRouter com credenciais salvas. Suporta texto, notícias, artigos acadêmicos e código. As pesquisas usam créditos do OpenRouter, mesmo com um modelo de chat gratuito. |
| 4 | DuckDuckGo | Não exige chave de API; pesquisa apenas texto. Limites de acesso ou verificações de bot ainda podem causar falhas. |

Por exemplo, se o Brave estiver indisponível ou falhar, a TomoriBot tenta SearXNG, depois OpenRouter e DuckDuckGo quando oferecem suporte à pesquisa. Pesquisas de imagem e vídeo não podem recorrer ao DuckDuckGo.

:::tip
Defina um limite de uso no painel do Brave para controlar os custos de pesquisa.
:::

SearXNG e Crawl4AI são servidores opcionais de hospedagem própria; o Crawl4AI permite buscar páginas renderizadas no navegador. Consulte [Hospedagem própria](/self-hosting/).
