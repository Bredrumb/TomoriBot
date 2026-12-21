---
title: "Transcrição com Cohere Transcribe"
sidebar:
  order: 4
aiGenerated: true
---

Execute fala em texto rápida para o TomoriBot com o [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), um modelo pequeno de pesos abertos.

O TomoriBot se conecta a ele pelo endpoint de transcrição de áudio compatível com a OpenAI (`POST /v1/audio/transcriptions`) servido pela imagem vLLM da Cohere.

## Requisitos

- Uma GPU NVIDIA com Docker e o NVIDIA Container Toolkit. A imagem vLLM não tem modo de CPU.
- Fala em um dos 14 idiomas suportados: alemão, árabe, chinês (mandarim), coreano, espanhol, francês, grego, holandês, inglês, italiano, japonês, polonês, português ou vietnamita.

## Configuração

Inicie o servidor com a imagem vLLM da Cohere:

```bash
docker run -d --name cohere-asr --gpus all --ipc host -p 8000:8000 \
  -v ~/.cache/huggingface:/root/.cache/huggingface \
  -e VLLM_USE_V2_MODEL_RUNNER=1 \
  -e VLLM_MAX_AUDIO_DECODE_DURATION_S=4000 \
  -e VLLM_MAX_AUDIO_CLIP_FILESIZE_MB=700 \
  -e VLLM_MAX_AUDIO_DECODE_BYTES=536870912 \
  vllm/vllm-openai:cohere-asr-v2 \
  CohereLabs/cohere-transcribe-2.0-nano-vllm \
  --served-model-name cohere-transcribe-2.0-nano \
  --trust-remote-code \
  --gpu-memory-utilization 0.9
```

A primeira inicialização baixa o modelo. Execute `docker logs -f cohere-asr` e aguarde `Application startup complete`. A URL do endpoint é a raiz do servidor, como `http://127.0.0.1:8000`.

`--gpu-memory-utilization` é a fração da memória da GPU que o vLLM reserva. Diminua, por exemplo para `0.3`, quando a mesma GPU também roda seu modelo de chat ou de TTS.

## Registrar no TomoriBot

Execute `/providers`, escolha `Adicionar Novo Endpoint Personalizado` e use a compatibilidade da API de transcrição:

- Compatibilidade de API: `openai-compatible-transcription`
- `endpoint_url`: a raiz do seu servidor

Após salvar a conexão, selecione-a e use o menu suspenso do modelo para adicionar `cohere-transcribe-2.0-nano` como modelo de Transcrição. Preencha `Idioma sugerido` com o idioma que você fala, como `pt` ou `en`: o modelo detecta mal o idioma em trechos com menos de 4 segundos, e a maioria das falas no chat de voz é curta assim.

Em seguida, abra `/config` > Modelos > Trocar Modelos para selecionar e ativar o endpoint registrado.

## Usar transcrições

Após o registro, o TomoriBot transcreve anexos de áudio em segundo plano e adiciona o texto ao contexto do bate-papo. Use `/config` > Comportamento > Comportamento de Avisos somente se você também quiser que as transcrições sejam postadas de forma visível no bate-papo.
