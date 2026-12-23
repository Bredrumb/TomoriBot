---
title: "Web search and URL reading"
sidebar:
  order: 2
---

TomoriBot tries search engines in the following order and uses the first successful result. She skips
engines that are unavailable or do not support the requested category, and tries the next if a search
fails.

| Order | Search engine | Availability and coverage |
|---|---|---|
| 1 | Brave | Uses the Brave API key in `/providers` or, if absent, the bot host's key. Supports text, image, video, and news searches. |
| 2 | SearXNG | Optional self-hosted server. Supports those categories plus papers, code, files, and music. |
| 3 | OpenRouter Search | Available on OpenRouter turns with saved credentials. Supports text, news, papers, and code. Searches use OpenRouter credits, even with a free chat model. OpenRouter runs them through Exa, which keeps queries under [its own policy](https://exa.ai/privacy-policy). |

For example, if Brave is unavailable or fails, TomoriBot tries SearXNG, then OpenRouter when it
supports the search. If none of the three is set up, she can only search through a search MCP.

:::tip
Set a usage limit in your Brave dashboard to control search costs.
:::

SearXNG and Crawl4AI are optional self-hosted servers; Crawl4AI adds browser-rendered page fetching.
See [Self-Hosting](/self-hosting/).

### Using another search provider

You can connect a provider that offers a search MCP. Add its server URL as described in
[MCP servers](/features/capabilities/tools-and-extensions/mcp-servers/).

| Provider | Server URL | Access |
|---|---|---|
| Exa | `https://mcp.exa.ai/mcp` | No key needed, at a free rate limit |

The `Server Type` you choose decides how it works with the engines above:

- `Web Search` replaces every built-in search, including image, video, and news. Only one can be on.
  The engines above take over
  [when it fails](/features/capabilities/tools-and-extensions/mcp-servers/#when-a-search-mcp-fails), so
  a query can still reach Brave.
- `General Purpose` keeps built-in search, and the persona picks between the two.

These searches can use far more tokens, because the persona reads MCP results in full. Each Exa test
search returned about 27,000 characters.
