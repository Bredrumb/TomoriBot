---
title: "Suporte ao SillyTavern"
# Keyword-rich <title> targeting "SillyTavern character cards in Discord"
# queries; replaces Starlight's default for this page only. H1 and sidebar
# keep the plain title.
head:
  - tag: title
    content: "TomoriBot | Use Cards de Personagem do SillyTavern no Discord"
# Hand-written search snippet; overrides the auto-derived description from
# routeData.ts middleware.
description: "Importe cards de personagem e predefinições de prompt do SillyTavern no Discord com a TomoriBot. Traga seus personagens existentes para o seu servidor."
sidebar:
  order: 2
aiGenerated: true
---

TomoriBot pode importar recursos do [SillyTavern](https://github.com/SillyTavern/SillyTavern):
predefinições do Prompt Manager (que controlam a estrutura do prompt), cards de personagem (a definição do personagem)
e lorebooks (Character Books incorporados ou arquivos de world info avulsos).
Se você nunca usou o SillyTavern, pode pular esta página com segurança.

## Importação de Cards de Personagem

Traga um personagem existente do SillyTavern para o Discord com `/persona import`, que converte o
card automaticamente. Para criar uma nova persona inspirada no personagem, passe o card para
`/persona generate`.

| Formato | Reconhecido por |
|---|---|
| Card PNG | Metadados `chara` ou `char` incorporados |
| JSON estilo v2 | `name`, `description`, `first_mes` no nível raiz |
| JSON v3 | `spec: "chara_card_v3"` com um objeto `data` aninhado |
| `.charx` (pacote Character Card V3) | Um ZIP com `card.json`. Ícones, sprites, áudio e vídeo incluídos são ignorados; adicione um avatar em `/config` > `Persona` > `Identidade e Personalidade` e sprites em `/config` > `Persona` > `Sprites` |

| Campo importado | Limite padrão |
|---|---|
| Cada campo de texto | 5.000 caracteres |
| Atributos | 200 |
| Diálogos de exemplo | 100 por lado |
| Palavras-gatilho | 100 |

Para mapeamento de campos e conversão, consulte a
[arquitetura de suporte a cards](/architecture/integrations/sillytavern/card-support/).

:::tip
O Character Book de um card se torna o [lorebook](/features/knowledge/memory/lorebooks/) dessa persona. Entradas desativadas permanecem desativadas. Importar o card novamente substitui todo o lorebook da persona, incluindo as entradas que você adicionou.
:::

## Exportação de Cards de Personagem
<!-- anchor: character-card-export -->

Use `/persona export` e escolha um `output_format`:

| Formato | Abre em | Inclui |
|---|---|---|
| `PNG compatível com SillyTavern` | SillyTavern | Avatar, personalidade, diálogos de exemplo, prompt da persona e lorebook da persona. Sem gatilhos, toques, configurações de voz ou limites de canal do lorebook |
| `Cartão TomoriBot`, `JSON Bruto` | TomoriBot | Todas as configurações de persona do TomoriBot |
| `Pacote TomoriBot` (ZIP) | TomoriBot | Configurações de persona, mais sprites, mídia de referência de personagem e áudio de referência de voz atribuído |

O card do SillyTavern não possui saudação inicial, então adicione uma no SillyTavern antes de iniciar um chat.

## Predefinições de Prompt
<!-- anchor: prompt-presets -->

Uma predefinição do Prompt Manager do SillyTavern controla a ordem e o layout do prompt enviado ao modelo. Abra `/config` > `Plugins` > `Predefinições do SillyTavern` para importar predefinições, alternar nós individuais, alternar predefinições ativas ou restaurar a formatação padrão.

:::tip
Importar uma predefinição com um nome que já existe substitui essa predefinição, incluindo os nós que você ativou ou desativou, e ativa a nova. Dê um nome diferente a cada variante se quiser manter ambas.
:::

### O Que uma Predefinição Controla

- Ordem do prompt e colocação de marcadores
- Nós de prompt personalizados
- Nós de pós-histórico e injeção de profundidade
- Estado inicial habilitado para nós importados

### O que uma predefinição não substitui

Uma predefinição estrutura o layout do prompt; ela não substitui as fontes de texto que o preenchem:

- Instruções do sistema e campos de persona: `/config` > `Comportamento` > `Comportamento Geral`, `/config` > `Persona` > `Avançado` e `/config` > `Persona` > `Identidade e Personalidade`.
- Histórico de chat ao vivo, contexto de documentos recuperados e entradas de lorebook ativadas.
- Contexto automático: memórias do servidor, dados de emojis e figurinhas, listas de participantes e memórias de curto prazo.

### Como os Blocos Nativos São Mapeados

| Bloco nativo | Preenchido a partir de |
|---|---|
| `main` | A substituição de prompt do canal, quando configurada |
| `charDescription` | `/config` > `Persona` > `Avançado` |
| `charPersonality`, `dialogueExamples` | `/config` > `Persona` > `Identidade e Personalidade` |
| `chatHistory` | Histórico de mensagens do canal ao vivo |
| `worldInfoBefore`, `worldInfoAfter` | Entradas de lorebook para esse posicionamento, seguidas pelo contexto de documentos recuperados |

### Regra do Prompt de Sistema

Uma predefinição importada ativa controla totalmente o prompt do sistema. O prompt integrado do TomoriBot e seu prompt personalizado de `/config` > `Comportamento` > `Comportamento Geral` não são enviados, e os botões do prompt do sistema nessa página ficam bloqueados. Seu prompt personalizado volta quando você desativa a predefinição.

### Macros de predefinição
<!-- anchor: preset-macros -->

Use [macros de predefinição](/features/prompt-macros/#sillytavern-preset-macros) para inserir
detalhes da persona, a última mensagem do usuário ou a hora do servidor em um nó de predefinição.

### Instruções condicionais
<!-- anchor: conditional-instructions -->

Use [condicionais de predefinição](/features/prompt-macros/#preset-conditionals) para escolher
instruções com base em um valor, como se a persona tem uma descrição.

### Notas de Compatibilidade

- Os nós desabilitados em `prompt_order` permanecem inativos até serem habilitados em `/config` > `Plugins` > `Predefinições do SillyTavern`. Nós vazios e somente comentários nunca são enviados.
- A ordem dos marcadores é literal: colocar `chatHistory` à frente de `dialogueExamples` coloca o histórico de conversa primeiro. Marcadores de world info posicionam o lore Always On; lore ativado, documentos recuperados, presença e o relógio ficam perto dos quatro turnos de fala mais recentes. A memória de curto prazo recente ou entre canais também fica perto dessas mensagens, ou mais perto se configurada.
- As injeções pós-histórico se fundem no histórico de conversas existente, em vez de serem enviadas como mensagens independentes.
- Pós-processamento Regex, parâmetros de amostragem definidos pela predefinição (temperatura, top-p) e predefinições em camadas não são suportados. Predefinições legadas de completação de texto são importadas com os blocos exclusivos do SillyTavern removidos.

Em `/help`, escolha `Plug-ins` e depois `Predefinições do SillyTavern` para o guia no Discord. Para processamento interno de predefinições, consulte a [arquitetura do sistema de predefinições](/architecture/integrations/sillytavern/preset-system/).
