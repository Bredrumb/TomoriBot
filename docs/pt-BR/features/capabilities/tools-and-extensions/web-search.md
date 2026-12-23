---
title: "Pesquisa na web e leitura de URLs"
sidebar:
  order: 2
---

A TomoriBot tenta os mecanismos de pesquisa na ordem abaixo e usa o primeiro resultado bem-sucedido. Ela ignora os mecanismos indisponíveis ou que não suportam a categoria solicitada e tenta o próximo se uma pesquisa falhar.

| Ordem | Mecanismo | Disponibilidade e cobertura |
|---|---|---|
| 1 | Brave | Usa a chave de API do Brave configurada em `/providers`. Se essa chave não estiver configurada, usa a chave do host do bot. Suporta pesquisas de texto, imagem, vídeo e notícias. |
| 2 | SearXNG | Servidor opcional de hospedagem própria. Suporta essas categorias, além de artigos acadêmicos, código, arquivos e música. |
| 3 | OpenRouter Search | Disponível em turnos do OpenRouter com credenciais salvas. Suporta texto, notícias, artigos acadêmicos e código. As pesquisas usam créditos do OpenRouter, mesmo com um modelo de chat gratuito. O OpenRouter faz essas pesquisas por meio da Exa, que guarda as consultas de acordo com [a própria política](https://exa.ai/privacy-policy). |

Por exemplo, se o Brave estiver indisponível ou falhar, a TomoriBot tenta o SearXNG e depois o OpenRouter, quando ele oferece suporte àquele tipo de pesquisa. Se nenhum dos três estiver configurado, ela só consegue pesquisar por meio de um MCP de pesquisa.

:::tip
Defina um limite de uso no painel do Brave para controlar os custos de pesquisa.
:::

SearXNG e Crawl4AI são servidores opcionais de hospedagem própria; o Crawl4AI permite buscar páginas renderizadas no navegador. Consulte [Hospedagem própria](/self-hosting/).

### Como usar outro provedor de pesquisa

Você pode conectar um provedor que ofereça um MCP de pesquisa. Para adicionar a URL do servidor dele, siga as instruções em [Servidores MCP](/features/capabilities/tools-and-extensions/mcp-servers/).

| Provedor | URL do servidor | Acesso |
|---|---|---|
| Exa | `https://mcp.exa.ai/mcp` | Não precisa de chave; o uso gratuito tem limite de requisições |

O `Tipo de Servidor` que você escolher define como o MCP funciona com os mecanismos acima:

- `Pesquisa na Web` substitui todas as pesquisas integradas, inclusive as de imagem, vídeo e notícias. Só um MCP desse tipo pode ficar ativado por vez. Os mecanismos acima assumem [quando ele falha](/features/capabilities/tools-and-extensions/mcp-servers/#when-a-search-mcp-fails), então uma consulta ainda pode chegar ao Brave.
- `Propósito Geral` mantém a pesquisa integrada, e a persona escolhe entre ela e a do MCP.

Essas pesquisas podem consumir muito mais tokens, porque a persona lê os resultados do MCP na íntegra. Cada pesquisa de teste com a Exa retornou cerca de 27.000 caracteres.
