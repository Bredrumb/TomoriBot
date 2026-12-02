---
title: "Suporte a Proxy de Mensagens"
head:
  - tag: title
    content: "TomoriBot | Suporte ao PluralKit e PluralBuddy para sistemas plurais no Discord"
description: "Use mensagens enviadas por proxy do PluralKit ou PluralBuddy com a TomoriBot, dando a cada alter ou membro do sistema sua própria identidade e memórias pessoais."
sidebar:
  order: 3
---

A TomoriBot funciona com mensagens enviadas por proxy do [PluralKit](https://pluralkit.me/) e [PluralBuddy](https://pluralbuddy.app/). Quando ativado, ela responde diretamente às mensagens de webhook e trata cada membro do sistema ou alter como uma pessoa com nome, perfil e memórias pessoais próprios.

## Como ativar

Execute `/personal message-proxy` e escolha o serviço:

- `/personal message-proxy service:pluralkit`
- `/personal message-proxy service:pluralbuddy`
- `/personal message-proxy service:none` para desativar

Execute o comando na conta do Discord que envia suas mensagens. A configuração acompanha sua conta em todos os servidores, então os membros do sistema não precisam ativá-la individualmente. Se você não usa um bot proxy, mantenha `none` para evitar atrasos nas mensagens normais.

:::tip
Definir o serviço como `none` não exclui os alters já armazenados pela TomoriBot. Seus perfis e memórias continuam disponíveis em `/personal config identity:` e `/personal memories identity:`, permitindo reativar o serviço depois sem perdê-los.
:::

Depois que a TomoriBot responder a um alter pelo menos uma vez, você pode personalizar seu perfil e suas memórias usando a opção `identity`:

- `/personal config identity:` para definir apelido, pronomes ou aparência do alter
- `/personal memories identity:` para ver ou editar suas memórias pessoais

Configurações de toda a conta, como níveis de privacidade, chaves de API, cotas e tempos de recarga, permanecem na conta principal do Discord e se aplicam a todos os alters.

## PluralKit e PluralBuddy

### PluralKit
<!-- anchor: pluralkit -->

Funciona sem configuração adicional. Ao conhecer um membro pela primeira vez, a TomoriBot importa automaticamente sua biografia pública do PluralKit como memória inicial e seus pronomes públicos para o perfil. Descrições públicas do sistema também são incluídas no contexto.

:::tip
A TomoriBot não relê a biografia do PluralKit após verificar o membro pela primeira vez. Se a biografia mudar depois, atualize a memória salva com `/personal memories identity:`.
:::

### PluralBuddy
<!-- anchor: pluralbuddy -->

Seu alter deve usar o modo de proxy `webhook` ou `both` do PluralBuddy (o modo apenas de apelido não é detectado). Quem usa hospedagem própria precisa concluir a [configuração OAuth do PluralBuddy](/self-hosting/pluralbuddy-oauth/) uma vez antes que usuários possam selecionar o serviço.

*(O Tupperbox não é compatível porque não oferece uma API de verificação para a TomoriBot confirmar quem enviou uma mensagem de webhook. Para detalhes técnicos, consulte a [arquitetura de proxy de mensagens](/architecture/integrations/message-proxy/) e a [arquitetura do adaptador PluralKit](/architecture/integrations/pluralkit/).)*
