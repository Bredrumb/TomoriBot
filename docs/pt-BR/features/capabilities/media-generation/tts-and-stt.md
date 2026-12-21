---
title: "Voz: TTS & STT"
sidebar:
  order: 3
---

A TomoriBot pode enviar mensagens de voz e transcrever anexos de áudio. A conversão de texto para
fala (TTS) dá voz à persona. A conversão de fala para texto (STT) transforma seu áudio em palavras
que a persona pode responder. Para conversar ao vivo em um canal de voz, consulte
[Configure o chat de voz](/features/capabilities/voice-chat/setup/).

## Conversão de texto para fala
<!-- anchor: text-to-speech -->

Peça uma mensagem de voz à persona ou use `/generate voice-message`. Ela envia no máximo uma
mensagem de voz por resposta.

| Para | Acesse |
|---|---|
| Permitir mensagens de voz | `/config` > `Plugins` > `Ferramentas Disponíveis` > `Mensagens e Chat de Voz` |
| Definir a voz da persona | `/config` > `Persona` > `Voz` |
| Escolher os modelos de TTS do servidor | `/config` > `Modelos` > `Trocar Modelos` > `TTS (Design de Voz)` ou `TTS (Clone de Voz)` |
| Escolher seus próprios modelos de TTS | `/personal config` > `Modelos` > `Trocar Modelos` |
| Gerenciar amostras de voz | `/config` > `Modelos` > `Parâmetros TTS e Vozes` |

:::tip
Use `voice_design` ou `voice_sample` em `/generate voice-message` para testar uma voz em uma única
mensagem sem alterar a voz salva da persona.
:::

### Tipos de voz
<!-- anchor: voice-types -->

| Tipo | Criada a partir de | Exemplo |
|---|---|---|
| Design de Voz | Uma descrição escrita | "uma voz calorosa e suave" |
| Clone de Voz | Uma gravação de referência | Um clipe limpo com apenas uma pessoa falando |

Cada tipo precisa de um modelo compatível. Quando uma persona tem os dois, a TomoriBot tenta a
gravação primeiro. Para dar preferência à descrição, defina `Priorizar Fonte de Voz` como
`Design de Voz` em `/config` > `Persona` > `Voz`. Se a gravação estiver ilegível ou o provedor de
clonagem falhar, a TomoriBot tenta a descrição uma vez, e os provedores podem cobrar pelas duas
tentativas. Escolher uma fonte ou um modelo explicitamente evita essa nova tentativa.

Personas sincronizadas com uma voz predefinida podem falar assim que você seleciona um modelo
compatível. Depois de atribuir sua própria gravação, escolha a referência da predefinição da
personagem na lista de vozes para voltar. Os cartões de persona exportados mantêm a descrição e a
prioridade, mas deixam as gravações de fora.

### Provedores
<!-- anchor: tts-providers -->

| Provedor | Design de Voz | Clone de Voz | Detalhes |
|---|---|---|---|
| Google Gemini, Vertex AI | Sim | Não | [Voz & Áudio](/features/setup-administration/providers-and-models/#voice-and-audio) |
| OpenRouter | Sim | Sim | [Voz & Áudio](/features/setup-administration/providers-and-models/#voice-and-audio) |
| ElevenLabs | Não | Sim | [ElevenLabs](/features/setup-administration/providers-and-models/#elevenlabs) |
| Motores locais | Alguns | Sim | [Guias de texto para fala](/self-hosting/local-endpoints/text-to-speech/) |

Se o seu modelo pessoal falhar, a TomoriBot usa o modelo do servidor quando o fallback do servidor
está ativado. Um modelo escolhido para uma única mensagem nunca recorre a outro.

## Fala para texto
<!-- anchor: speech-to-text -->

Um modelo de transcrição transforma anexos de áudio e mensagens de voz em texto que a persona pode
usar.

| Para | Acesse |
|---|---|
| Escolher o modelo do servidor | `/config` > `Modelos` > `Trocar Modelos` > `Fala para Texto` |
| Parar de transcrever com a chave do servidor | Escolha `- Nenhum Modelo` nesse slot |
| Escolher seu próprio modelo | `/personal config` > `Modelos` > `Trocar Modelos` > `Fala para Texto` |
| Mostrar transcrições no chat | `/config` > `Comportamento` > `Comportamento de Avisos` > `Transcrições de Fala` |

| Provedor | Modelos |
|---|---|
| Google Gemini, Vertex AI | Modelos de transcrição do Gemini |
| OpenRouter | Qualquer modelo de transcrição, adicionado pelo ID do modelo em `/providers` |
| ElevenLabs | `scribe_v3` (padrão), `scribe_v2` |
| Motores locais (apenas no servidor) | [Guias de fala para texto](/self-hosting/local-endpoints/speech-to-text/) |

Adicionar a chave de um provedor hospedado seleciona o modelo padrão dele quando nenhum outro está
transcrevendo. O provedor cobra por cada mensagem de voz que transcreve. Seu próprio modelo usa sua
chave primeiro e o modelo do servidor se o fallback do servidor estiver ativado. Para transcrição
durante chamadas, consulte
[Configure o chat de voz](/features/capabilities/voice-chat/setup/#choose-speech-models).

`Transcrições de Fala` fica desativado por padrão, e a TomoriBot ainda usa transcrições
bem-sucedidas na conversa. Enquanto estiver desativado, a transcrição fica em cache por duas horas.
Se a mensagem ainda estiver no histórico recente depois disso ou após uma reinicialização, a
transcrição poderá ser cobrada novamente.
