---
title: "Configure o chat de voz"
sidebar:
  label: "Configuração"
  order: 1
aiGenerated: true
---

A TomoriBot pode entrar em um canal de voz do servidor, ouvir todo mundo no canal e responder em
voz alta como a persona principal ou um alter. As chamadas nos modos Padrão e Mínimo usam três
modelos. Um ouve você, outro escreve a resposta e o terceiro fala. Você pode usar um serviço
hospedado para cada modelo ou executá-lo no seu computador.

## Demonstração ao vivo
<!-- anchor: live-demo -->

<iframe
  src="https://www.youtube-nocookie.com/embed/aT7w9wrhPQ8"
  title="TomoriBot Voice Chat live demo"
  style="display: block; width: 100%; aspect-ratio: 16/9; border: 0; border-radius: 12px;"
  loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin"
  allow="encrypted-media; picture-in-picture; fullscreen"
  allowfullscreen
></iframe>

[Assista à demonstração ao vivo no YouTube](https://youtu.be/aT7w9wrhPQ8)

## Configure o servidor
<!-- anchor: set-up-the-server -->

1. Em `/providers`, adicione as chaves ou os endpoints que você quer usar.
2. Em `/config` > `Modelos` > `Trocar Modelos`, selecione um modelo de resposta, um modelo de
   `Fala para Texto` que entenda seu idioma e um modelo de `TTS (Design de Voz)` ou
   `TTS (Clone de Voz)`.
3. Em `/config` > `Persona` > `Voz`, salve uma voz para cada persona que você quiser chamar.
   Dependendo do modelo de fala, você pode usar uma descrição em texto, uma amostra de referência
   ou o nome de uma voz.
4. Em `/config` > `Plugins` > `Ferramentas Disponíveis`, marque `Mensagens e Chat de Voz`.
5. Conceda ao bot as permissões `Ver canal`, `Conectar`, `Falar` e `Enviar mensagens` no canal
   de voz. Para ter transcrições escritas, conceda também `Gerenciar webhooks`.

Em `/config` > `Canais` > `Substituições de Canal`, quem gerencia o servidor pode definir um modelo
de resposta, um prompt ou uma nota de contexto para cada canal de voz. Essas configurações valem
para chamadas nos modos Padrão e Mínimo. Se você usa uma chave pessoal para respostas de texto,
seu modelo tem prioridade quando você fala. Um modelo definido para a persona também tem
prioridade sobre o modelo do canal.

O [Gemini Live](/features/capabilities/voice-chat/gemini-live/) usa seu próprio modelo nas
chamadas individuais.

## Configure para uso pessoal
<!-- anchor: set-up-for-your-own-use -->

Depois de configurar o servidor, qualquer membro pode usar suas próprias chaves para a parte da
chamada em que participa. A TomoriBot usa seus modelos para ouvir e responder a você. As outras
pessoas continuam usando as próprias configurações. Se o servidor exigir chaves pessoais, configure
as suas antes de entrar.

1. Em `/personal providers`, adicione suas chaves ou seus endpoints.
2. Em `/personal config` > `Modelos` > `Trocar Modelos`, selecione um modelo de resposta, um
   modelo de `Fala para Texto` e um modelo de `TTS (Design de Voz)` ou `TTS (Clone de Voz)`. Se
   você deixar algum modelo sem selecionar, a TomoriBot usa o do servidor, a menos que o servidor
   exija chaves pessoais.
3. Em `/personal config` > `Modelos` > `Reservas`, use `Fallback com o Modelo do Servidor` para
   escolher se o modelo do servidor assume quando seu provedor falhar.

## Escolha os modelos de fala
<!-- anchor: choose-speech-models -->

Google, OpenRouter, ElevenLabs e Vertex AI oferecem modelos de fala hospedados. Veja o que cada um
oferece em [Voz: TTS & STT](/features/capabilities/media-generation/tts-and-stt/#text-to-speech).

| Modelo de fala para texto | Em uma chamada |
|---|---|
| ElevenLabs Scribe v3 e v2, Google Gemini 3.5 Transcribe | Transcreve enquanto você fala, com cobrança pela tarifa de tempo real para quem possui a chave usada |
| Endpoints personalizados compatíveis com OpenAI com transcrição manual em tempo real | Transcreve enquanto você fala |
| Vertex AI, OpenRouter, outros endpoints personalizados | Transcreve cada segmento depois que você faz uma pausa |

Se uma solicitação com streaming falhar, a TomoriBot transcreve o segmento salvo em uma única solicitação.

Motores locais rodam no seu computador sem cobrança pelo uso. Um motor com streaming começa a
falar enquanto ainda gera a frase. Assim, você ouve a resposta mais cedo.

### Texto para fala local
<!-- anchor: local-text-to-speech -->

| Motor | Clonagem de voz | Design de voz | Idiomas | Streaming em chamadas |
|---|---|---|---|---|
| [Breeze TTS 2](/self-hosting/local-endpoints/text-to-speech/breeze/) | Sim | Sim | Inglês, mandarim | Sim |
| [ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/) | Sim | Não | [Veja a documentação do projeto](https://github.com/Zyphra/ZONOS3-Mini#readme) | Sim |
| [Qwen3-TTS](/self-hosting/local-endpoints/text-to-speech/qwen3tts/) | Sim | Sim | Vários idiomas | Só NVIDIA |
| [VoxCPM2](/self-hosting/local-endpoints/text-to-speech/voxcpm2/) | Sim | Sim | 30 idiomas | Sim |
| [Fish Audio S2 Pro](/self-hosting/local-endpoints/text-to-speech/fishs2/) | Sim | Não | Vários idiomas | Sim |
| [CosyVoice 3](/self-hosting/local-endpoints/text-to-speech/cosyvoice3/) | Sim | Não | 9 idiomas | Ativação opcional |
| [MOSS-TTS](/self-hosting/local-endpoints/text-to-speech/moss/) | Sim | Inglês, chinês | Vários idiomas | Não |
| [Chatterbox](/self-hosting/local-endpoints/text-to-speech/chatterbox/) | Sim | Não | Inglês | Não |
| [IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/) (v5 Small, v4.1) | Sim | Sim | Japonês | Não |

Ouça amostras e compare velocidades em [Comparação de Motores TTS](/self-hosting/local-endpoints/text-to-speech/comparison/).

### Fala para texto local
<!-- anchor: local-speech-to-text -->

| Motor | Idiomas | Transcreve enquanto você fala |
|---|---|---|
| [WhisperX](/self-hosting/local-endpoints/speech-to-text/whisperx/) | Vários idiomas | Sim |
| [whisper.cpp](/self-hosting/local-endpoints/speech-to-text/whispercpp/) | Vários idiomas | Não, só quando você faz uma pausa |
| [KoboldCPP](/self-hosting/local-endpoints/speech-to-text/koboldcpp/) | Vários idiomas | Não, só quando você faz uma pausa |
| [Cohere Transcribe](/self-hosting/local-endpoints/speech-to-text/cohere-transcribe/) | 14 idiomas | Não, só quando você faz uma pausa |

Se você hospeda o bot, um [detector local de turno de voz](/self-hosting/local-endpoints/turn-detection/)
ajuda o bot a identificar quando você terminou de falar.

Para usar seus motores com o bot hospedado, cadastre um endereço que ele consiga acessar por
HTTPS público, como um [Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Inicie sua primeira chamada
<!-- anchor: start-your-first-call -->

Entre em um canal de voz e execute `/voice join`. Para chamar um alter, selecione o nome dele na
lista `persona`. A TomoriBot prepara os três modelos e avisa na resposta privada quando estiver
pronta. Veja como [conversar em uma chamada](/features/capabilities/voice-chat/talking-in-a-call/)
ou consulte a [solução de problemas](/features/capabilities/voice-chat/troubleshooting/) se ela não responder.
