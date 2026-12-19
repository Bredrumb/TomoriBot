---
title: "Breeze TTS 2 (C++)"
---

O [Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp) clona e cria vozes em inglês e mandarim. Você pode adicionar sons como uma risada dentro do roteiro ou descrever a entonação separadamente. A [licença do modelo](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE) cobre pesquisa e hospedagem própria não comercial.

## Inicie o servidor
<!-- anchor: start-the-server -->

1. Baixe a compilação Vulkan para Windows ou Linux na [página de lançamentos](https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases). Extraia-a e use a pasta que contém `breeze-server`.
2. Baixe `breeze-tts-2-q4_k.gguf` dos [arquivos GGUF](https://huggingface.co/HoppouAI/Breeze-TTS-2.cpp/tree/main) para a mesma pasta. O guia oficial estima cerca de 3 GB de VRAM para Q4_K e cerca de 4 GB para Q8_0.
3. Inicie o servidor nessa pasta.

```powershell
.\breeze-server.exe breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

```sh
./breeze-server breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

O servidor pré-compilado usa Vulkan em GPUs NVIDIA, AMD e Intel compatíveis. Adicione `--cpu` para forçar inferência na CPU. Se o TomoriBot rodar no mesmo host em desenvolvimento, inclua `127.0.0.1:8137` em `ALLOW_PRIVATE_NETWORK` e registre `http://127.0.0.1:8137`.

Para um bot remoto, coloque o Breeze atrás de um proxy reverso autenticado. O servidor em si não tem autenticação nem limite de taxa. Encaminhe `GET /health` e `POST /v1/audio/speech`. Se você usar o [perfil de TTS do Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/), mude o caminho de TTS para `^/(health|v1/audio/speech)$` para o Breeze. Use a URL raiz do proxy e insira um token de autenticação se o proxy exigir um.

## Registre o Breeze

1. Em `/providers` ou `/personal providers`, escolha `Adicionar Novo Endpoint Personalizado`. Insira a URL raiz do servidor e escolha `Breeze TTS 2 (C++)` em `Compatibilidade de API`.
2. Nessa conexão, adicione um modelo de `Fala`. Deixe `Modo de Fonte de Voz` em `Automático` para usar clonagem e design de voz, ou escolha um único modo para reservar o outro para outro mecanismo.

Para um registro do servidor, adicionar o modelo de fala ativa os modos suportados por ele. Troque de mecanismo em `/config` > `Modelos` > `Trocar Modelos`. Atribua uma amostra ou uma descrição de voz em `Persona` > `Voz` para respostas automáticas por voz.

Para uma chamada, atribua a amostra ou a descrição à persona principal e siga a [configuração do chat de voz](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). O Breeze transmite áudio à medida que gera a fala nas chamadas nos modos Padrão e Mínimo.

Para um registro pessoal, selecione o endpoint na opção `model` de `/generate voice-message` e forneça `voice_sample` ou `voice_design` na mesma execução. Os materiais de voz de persona armazenados no servidor permanecem com o destino de fala configurado do servidor.

## Clone uma voz e oriente a entrega

O Breeze usa um clipe de referência limpo e sua transcrição exata. Insira a transcrição ao adicionar uma amostra à biblioteca do servidor ou quando o formulário de `/generate voice-message` abrir para um clipe enviado.

Se a amostra salva não tiver transcrição, a TomoriBot usa a próxima fonte de voz disponível da persona. Quando o Breeze estiver ocupado, a TomoriBot faz até duas novas tentativas em chamadas. Para mensagens de voz, ela tenta novamente por até cerca de 16 segundos.

Use `[laugh]`, `[sigh]`, `[cough]` ou `[clears throat]` em um roteiro em inglês. Em mandarim, use `[笑]`, `[叹气]`, `[咳嗽]` ou `[清嗓子]`. Para a entrega de toda a fala, use `Direção de Entrega (Opcional)`. Por exemplo, insira `Whisper the whole sentence softly` lá e coloque apenas o diálogo no roteiro.
