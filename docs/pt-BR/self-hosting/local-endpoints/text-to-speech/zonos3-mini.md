---
title: "ZONOS3-Mini"
---

O ZONOS3-Mini fala com a voz de uma gravação de referência. A TomoriBot pode usar a mesma amostra da persona em mensagens de voz e chamadas nos modos Padrão e Mínimo. O Gemini Live usa sua própria voz predefinida.

## Conecte o servidor

1. Inicie um servidor ZONOS3-Mini seguindo as [instruções do projeto](https://github.com/Zyphra/ZONOS3-Mini#readme). O endereço padrão na mesma máquina é `http://127.0.0.1:1919`.
2. Em `/providers`, adicione um endpoint personalizado de fala com a compatibilidade de API `openai-compatible-tts`. Informe a URL base do servidor e seu token se a autenticação estiver ativada. Para um bot de desenvolvimento em loopback, inclua o host e a porta em `ALLOW_PRIVATE_NETWORK`. No Docker, use o endereço acessível pelo contêiner do bot.
3. Adicione um modelo de fala. Você pode dar um nome para o Discord ou deixar o ID em branco. Ao salvar a conexão, a TomoriBot lê o ID do modelo de `GET /v1/models` e verifica se o servidor aceita o envio de amostras de voz ou tem o serviço auxiliar de codificação de referências. Para detectar um endpoint existente, edite e salve sua conexão em `/providers`. Em `/config` > `Modelos` > `Trocar Modelos`, selecione o modelo para `TTS (Clone de Voz)`.
4. Em `/config` > `Persona` > `Voz`, escolha uma persona e selecione uma amostra de referência, ou use `+ Adicionar Amostra` para enviar uma gravação limpa de uma pessoa falando. Se também configurou Design de Voz, selecione `Clone de Voz` como fonte preferida para usar a gravação.

## Experimente a voz

Use `/generate voice-message` com a amostra salva da persona. Em um servidor Zonos padrão, a TomoriBot envia o clipe no primeiro uso e salva o ID da voz para reutilizá-lo em outras mensagens e chamadas. Com o serviço auxiliar, ela salva a voz codificada. Um clipe anexado ao comando vale apenas para aquela mensagem.

Para uma chamada, atribua a amostra à persona principal e siga a [configuração do chat de voz](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). A primeira chamada pode demorar mais enquanto o Zonos processa o clipe na preparação. Chamadas transmitem áudio PCM e mensagens solicitam WAV.

## Prepare vozes de referência completas

Se frases curtas saírem incompreensíveis com uma amostra enviada, ative a codificação de referências no host do Zonos. O serviço auxiliar opcional da TomoriBot usa `zac-encoder-cli`, `zac-encoder.gguf` e `ssl-teacher.gguf`. Ele codifica até os primeiros 60 segundos de uma amostra salva. A TomoriBot guarda os códigos com a amostra para aquela conexão. Assim, chamadas e mensagens de voz podem usar a voz após o Zonos reiniciar.

1. Use uma imagem do Zonos que contenha `zac-encoder-cli`. A partir da pasta do repositório da TomoriBot, compile o serviço auxiliar usando essa imagem.
   ```sh
   docker build --build-arg ZONOS_IMAGE=tomori-zonos3-mini:cuda -t zonos-reference-helper servers/tts/zonos
   ```
2. Defina `ZONOS_HELPER_TOKEN` no shell com o token bearer usado para essa conexão de fala. Monte a pasta que contém os dois arquivos do codificador e inicie o serviço auxiliar.
   ```sh
   docker run -d --name zonos-reference-helper --gpus all -p 127.0.0.1:1920:1920 \
     -e ZONOS_HELPER_TOKEN -v "/absolute/path/to/encoder:/encoder:ro" zonos-reference-helper --device gpu
   ```
   Para codificar com a CPU, compile a partir da imagem para CPU, omita `--gpus all` e passe `--device cpu`. Em uma instalação nativa do Zonos, coloque `zac-encoder-cli` no PATH e execute `python3 servers/tts/zonos/reference_helper.py --encoder-dir /absolute/path/to/encoder --device cpu`.
3. Encaminhe `/tomori/zonos/v1` e seus subcaminhos no host de fala para o serviço auxiliar na porta 1920. Mantenha as rotas existentes do Zonos na porta 1919 e encaminhe o token bearer ao serviço auxiliar. Se sua URL base for `https://tts.example.com/speech`, encaminhe `https://tts.example.com/speech/tomori/zonos/v1` e seus subcaminhos ao serviço auxiliar. Remova o prefixo `speech` antes de encaminhar. No Cloudflare Tunnel, coloque a regra do serviço auxiliar antes da regra geral de fala. Mantenha a autenticação nas duas rotas.
4. Edite e salve a conexão em `/providers` com o token. Use `/voice join` ou gere uma mensagem de voz com uma amostra salva. No primeiro uso, a TomoriBot envia o WAV e consulta o serviço auxiliar até a voz ficar pronta. Uma chamada mostra um aviso de preparação. O serviço auxiliar processa uma amostra por vez. Se estiver ocupado com outra voz, tente novamente quando ela estiver pronta.

Os códigos locais ficam em `data/voice-samples/`, ao lado do WAV. Para S3 ou GCS, dê ao bot permissão para ler, gravar, listar e excluir objetos no prefixo de amostras de voz. Excluir uma amostra também remove os códigos salvos. Um anexo avulso segue o fluxo normal de envio do Zonos.

## Direção de entrega

Se o servidor anunciar controle de humor em `GET /v2/controls`, a persona poderá escolher um humor para cada resposta falada. Para experimentar, abra `/generate voice-message`, use o mesmo roteiro duas vezes e informe `calm` e depois `excited` em `Direção de Entrega (Opcional)`. As outras opções são `happy`, `sad` e `angry`. Deixe o campo em branco para ouvir a voz sem essa orientação. Depois de alterar o pacote de controle do servidor, salve a conexão novamente em `/providers`.

Uma amostra de referência salva tem prioridade sobre um ID de voz informado em uma versão anterior. Uma persona que tenha apenas uma voz integrada antiga ainda pode usá-la. Se o Zonos perder um clipe registrado após reiniciar, a TomoriBot o registra novamente na próxima solicitação.

Se a síntese funcionar com uma voz integrada, mas falhar com uma amostra, confira se o proxy reverso permite `POST /v2/speakers` e encaminha `X-TTS-Session-ID` tanto no registro quanto em `POST /v1/audio/speech`. Consulte a [API HTTP do Zonos](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md).
