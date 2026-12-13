---
title: "ZONOS3-Mini"
---

O ZONOS3-Mini fala com a voz de uma gravação de referência.

## Conecte o servidor

1. Inicie um servidor ZONOS3-Mini seguindo as [instruções do projeto](https://github.com/Zyphra/ZONOS3-Mini#readme). O endereço padrão na mesma máquina é `http://127.0.0.1:1919`.
2. Em `/providers`, adicione um endpoint personalizado de fala com a compatibilidade de API `openai-compatible-tts`. Informe a URL base do servidor e seu token se a autenticação estiver ativada. Para um bot de desenvolvimento em loopback, inclua o host e a porta em `ALLOW_PRIVATE_NETWORK`. No Docker, use o endereço acessível pelo contêiner do bot.
3. Adicione um modelo de fala. Você pode dar um nome para o Discord ou deixar o ID em branco. Ao salvar a conexão, a TomoriBot lê o ID do modelo de `GET /v1/models` e verifica o suporte ao envio de vozes em `GET /v2/capabilities`. Para detectar um endpoint existente, edite e salve sua conexão em `/providers`. Em `/config` > `Modelos` > `Trocar Modelos`, selecione o modelo para `TTS (Clone de Voz)`.
4. Em `/config` > `Persona` > `Voz`, escolha uma persona e selecione uma amostra de referência, ou use `+ Adicionar Amostra` para enviar uma gravação limpa de uma pessoa falando. Se também configurou Design de Voz, selecione `Clone de Voz` como fonte preferida para usar a gravação.

## Experimente a voz

Use `/generate voice-message` com a amostra salva da persona. No primeiro uso, a TomoriBot envia o clipe ao Zonos e salva o ID da voz para essa amostra e endpoint. Mensagens posteriores o reutilizam. Um clipe anexado ao comando vale apenas para aquela mensagem.
