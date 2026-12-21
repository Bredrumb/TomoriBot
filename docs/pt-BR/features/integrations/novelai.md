---
title: "NovelAI"
sidebar:
  order: 4
aiGenerated: true
---

O NovelAI conecta modelos de texto (`GLM 4.6`, `Xialong`, `Kayra`, `Erato`) e geração de imagens de anime.
Você pode usar o NovelAI para ambos ou combinar sua geração de imagens com outro provedor de chat.

## Modelos de texto e assinatura
<!-- anchor: text-models-and-subscription -->

| Modelo | Observações |
|---|---|
| `GLM 4.6` | Padrão |
| `Xialong` | Exige Opus. A seleção verifica sua chave salva ou a chave que você adicionar em seguida |
| `Erato` | Exige Opus |
| `Kayra` | |

A assinatura da chave em uso determina o limite de contexto. Administradores do servidor podem
verificar o limite de geração do Opus com `/novelai usage`.

O [guia de formato de chat](https://docs.novelai.net/en/text/chatformat/) do NovelAI descreve a
abordagem em estilo de história usada para `Kayra` e `Erato`; `GLM 4.6` e `Xialong` usam modelos de chat
separados. A filtragem e o polimento abaixo são as adaptações do TomoriBot.

## Predefinições de amostragem
<!-- anchor: sampling-presets -->

Trocar de modelo de texto, para o servidor ou só para você, carrega a predefinição desse modelo e
ativa temperatura, top-k, top-p e min-p com os valores da predefinição.

| Modelo | Predefinição |
|---|---|
| `Kayra` | `Carefree-Kayra` |
| `Erato` | `Erato-Shosetsu` |
| `Xialong` | `Default-Xialong` |
| `GLM 4.6` | Seus próprios padrões |

Altere as predefinições ou amostradores em `/config` > `Modelos` > `Samplers de Texto e Parâmetros`.
Suas edições continuam valendo até você trocar de modelo, mesmo se substituir a chave.

## Contexto e configurações
<!-- anchor: context-and-settings -->

Configurações omitidas permanecem salvas em `/config` > `Comportamento` > `Comportamento Geral` para outros provedores.

| Conteúdo ou configuração | Tratamento no NovelAI |
|---|---|
| Atributos de persona, diálogos de exemplo, conversa e memórias | Mantidos, incluindo memórias pessoais visíveis e de curto prazo. Filtros de privacidade e tags de memória continuam sendo aplicados. |
| Lorebooks | Mantidos como conteúdo das entradas. O lore sempre ativo fica junto das informações persistentes; o lore ativado fica acima dos últimos quatro turnos de fala. |
| Prompts do sistema, de persona e de canal; notas de contexto; regras do humanizador; condicionamento; instruções do SillyTavern | Omitidos. O Xialong usa o prompt do sistema do NovelAI. |
| Status, informações de hora/canal/servidor, documentos e inventários de emojis/figurinhas/sprites | Omitidos. |
| Avisos de ferramentas de memória | Omitidos, incluindo avisos gerados antes de uma substituição pessoal ou fallback. |
| Metadados ATTG e estrelas de qualidade | ATTG significa Autor, Título, Tags e Gênero. O Xialong coloca metadados primeiro em suas informações persistentes e tem como padrão 4 estrelas. O Erato usa as estrelas configuradas; o Kayra omite estrelas. |
| Preenchimentos de resposta | Mantidos quando permitidos pelos controles de preenchimento. |
| Ferramentas e mídias | Sem chamadas de ferramentas de modelos de texto ou entrada de imagem/vídeo. Comandos de barra e comandos separados de geração de imagens continuam disponíveis. |
| Limites de tokens | Contados localmente reservando espaço para respostas. O tamanho de resposta configurado tem prioridade sobre o tamanho da predefinição e pode ser reduzido para caber. |

Rótulos de interlocutores externos conhecidos e linhas isoladas de `---` ou `***` interrompem a saída, mesmo com a
configuração compartilhada de parada por interlocutor desativada. Nomes, apelidos e rótulos de sprites da persona que responde
continuam permitidos. A proteção local preserva o código; paradas literais da API ainda podem corresponder dentro de código gerado.

## Corte de contexto
<!-- anchor: context-trimming -->

Memórias e lore compartilham até 20% da janela de contexto. As memórias mais antigas são removidas primeiro; entradas sem data usam a ordem de origem. O lore sempre ativo também pode ser cortado. Se o prompt ainda não couber, o TomoriBot o corta nesta ordem:

| Ordem | Conteúdo removido | Conteúdo protegido |
|---|---|---|
| 1 | Diálogos de exemplo extras | Uma troca de exemplo disponível |
| 2 | Memórias e lore | Sem mínimo |
| 3 | Histórico de conversa antigo | Até duas trocas recentes do histórico |

Atributos de persona, metadados ATTG e o turno atual também permanecem protegidos. A geração falha se o
contexto protegido não puder ser acomodado. O corte deixa as memórias, o lore e as mensagens salvas inalterados.

`/tool prompt snapshot` exibe o prompt final, contagens de tokens, limite de resposta e relatório de corte.

## Polimento de texto e entrega no Discord
<!-- anchor: text-polishing-and-discord-delivery -->

Os modelos do NovelAI escrevem no estilo do prompt, então o TomoriBot arruma a cópia do histórico,
das memórias, do lore e dos diálogos de exemplo que envia a eles. O texto salvo, outros provedores e
a gramática não são alterados.

| Arrumado | Mantido como está |
|---|---|
| Inícios de frases e linhas ficam em maiúscula, e nomes de personas usam as maiúsculas e minúsculas configuradas | Código, URLs, menções, marcação do Discord, listas, cabeçalhos, citações, tabelas e separadores |
| Pontos finais ausentes são adicionados: `*kisses juno*` se torna `*Kisses Juno.*` | Linhas que começam com código, URLs, menções, emojis ou caracteres não latinos |
| Memórias perdem rótulos de proprietário, IDs e prefixos de tags | Finais com emojis, kaomojis, código ou links não recebem ponto |
| Referências de respostas, reações e avisos administrativos são removidos. Gestos tornam-se ações | Textos literais de usuários contendo `System:` |
| | Preenchimentos de resposta e fragmentos de continuação |

Suas configurações do humanizador continuam controlando maiúsculas e minúsculas, pontuação e divisão
de mensagens no Discord.

## Geração de imagem
<!-- anchor: image-generation -->

Escolha os modelos do NovelAI em `/config` > `Modelos` > `Alterar modelos de imagem permitidos`, ou em
`/personal config` para seu próprio provedor. Gere diretamente com `/novelai generate image` ou peça no
chat quando o modelo de texto oferecer suporte a ferramentas.

### Referências
<!-- anchor: references -->

Diga ao TomoriBot quais partes de uma referência usar, por exemplo: desenhe a Mirri a partir da ficha
de personagem dela usando a roupa da segunda imagem da minha postagem. Você também pode pedir um avatar.

| Copiar de uma referência | Modelos |
|---|---|
| Personagem ou estilo de arte (ambos a partir da mesma imagem contam como uma referência) | V4.5, V5 |
| Roupa | V5 |

- A NovelAI [cobra 5 Anlas extras por imagem de referência](https://docs.novelai.net/en/image/precisereference/).
- A NovelAI mistura referências de pessoas diferentes em uma única pessoa, então o TomoriBot usa uma
  referência de personagem para apenas uma pessoa por imagem e desenha todas as outras a partir de
  suas descrições.

### Redesenhar parte de uma imagem
<!-- anchor: redraw-part-of-an-image -->

Informe a área e descreva o que deve substituí-la, sem imagens de referência extras. Isso usa um
modelo V4 ou V4.5 do servidor e envia a imagem de origem ao Google Gemini para localizar a área, então
o servidor precisa de credenciais do Google.

### Prompts e texto em imagens
<!-- anchor: prompts-and-text-in-images -->

A predefinição `Default + Image Generation Expert` escreve tags no estilo imageboard, com descrições
curtas para interações ou posicionamento de texto. Em cenas em grupo, o cenário compartilhado e as
direções de câmera ficam separados da aparência e das ações de cada personagem.

Para fala legível, peça ao TomoriBot para incluir o diálogo exato. Ele vai para uma seção final
`Text:`, e placas ou telas podem ser descritas no prompt da cena.

| Modelo | Idiomas do texto |
|---|---|
| V4, V4.5 | Inglês |
| V5 | Inglês, japonês, chinês |

Mantenha o texto solicitado curto e evite `no text` entre as tags positivas. Posicionamento e
tipografia, incluindo escrita japonesa vertical, são sugestões em vez de garantias.
