---
title: "Proxies e Acesso Remoto"
sidebar:
  label: "Visão Geral"
  groupLabel: "Proxies e Acesso Remoto"
  order: 8
---

Conecte o TomoriBot por meio de um proxy de API local ou acesse com segurança um motor em execução em outro computador.

## Escolha um guia

1. [ChatMock](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/): conecte uma ponte baseada no ChatGPT na sua máquina.
2. [CLIProxyAPI](/self-hosting/local-endpoints/proxies-and-remote-access/setup-cliproxyapi/): instale um proxy e registre modelos de um backend autorizado.
3. [Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/): dê a um motor local uma URL HTTPS para um bot hospedado separadamente.
4. [Opcional: Access e Caddy](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-access-and-caddy/): adicione uma verificação de autenticação separada e roteamento de API mais restrito.

Comece pelo guia de proxy se precisar de um. Configure o acesso remoto apenas quando o bot rodar em outra máquina.

## Escolha um método de acesso remoto
<!-- anchor: remote-access-methods -->

| Método | IP residencial | Redirecionamento de portas | Uso com o TomoriBot |
|---|---|---|---|
| Túnel nomeado do Cloudflare | Oculto | Não necessário | Recomendado: [guia do Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/) |
| Túnel rápido do Cloudflare (`trycloudflare.com`) | Oculto | Não necessário | Apenas para testes: o endereço muda e respostas em stream falham |
| Proxy reverso (Caddy, nginx) | Público | Necessário | Funciona, sem guia aqui |

Um proxy reverso exige HTTPS com um certificado confiável, como o Let's Encrypt, em um domínio que aponte para o seu IP público. O TomoriBot rejeita HTTP simples, certificados autoassinados e endereços IP puros. Qualquer pessoa que vir a URL pode descobrir o seu IP residencial, incluindo gerenciadores do servidor se você registrá-la por meio de `/providers`, portanto use `/personal providers`. Redirecione apenas a porta do proxy, mantenha o motor em `127.0.0.1` e permita apenas as [rotas que o TomoriBot usa](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/#configure-the-tunnel) com uma chave.

## Risco de conta
<!-- anchor: account-risk -->

:::danger[Use proxies de conta CLI por sua conta e risco]
Usar contas do Codex, Claude Code, Antigravity ou outras contas de CLI por meio de uma ponte de terceiros pode violar os termos do provedor e levar à suspensão ou encerramento da conta. Uma assinatura paga ou login bem-sucedido não garante permissão para uso com bot ou API de uso geral. Verifique as regras do seu provedor, plano e método de autenticação. O TomoriBot não oferece garantia de segurança da conta.
:::

As regras dos provedores variam:

- Os [termos da OpenAI](https://openai.com/policies/terms-of-use/) se aplicam ao uso individual de conta, com termos separados para API e serviços empresariais. Revise os termos aplicáveis à sua conta Codex e ao método de acesso da ponte.
- A [política de autenticação da Anthropic](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) restringe o uso de OAuth de assinatura e o roteamento por terceiros em nome de usuários. Ela orienta desenvolvedores que criam serviços a usar chaves de API ou provedores em nuvem suportados.
- Os [termos do Antigravity do Google](https://antigravity.google/terms) proíbem explicitamente o acesso de terceiros, como pontes OAuth do Antigravity, e permitem suspensão ou encerramento. Este guia não recomenda esse método de acesso.

Use apenas backends que você tenha autorização para acessar. Para integrações suportadas por provedores, use o provedor integrado do TomoriBot quando disponível, como o Google com uma [chave de API do Gemini](https://ai.google.dev/gemini-api/docs/api-key), ou um endpoint de API autorizado. O CLIProxyAPI, a CLI/aplicação original e o serviço de modelo upstream são produtos separados.
