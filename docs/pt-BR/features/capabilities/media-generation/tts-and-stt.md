---
title: "Voz: TTS & STT"
sidebar:
  order: 3
---

TomoriBot pode falar e ouvir em Discord: enviar respostas de voz com conversão de texto em fala (TTS) e transcrever mensagens de áudio em contexto de conversa com conversão de fala em texto (STT).

Escolha os provedores de fala em `/providers`, ou use `/personal providers` para seus próprios modelos de fala do Google, OpenRouter ou ElevenLabs. Você também pode executar modelos de voz locais no seu próprio hardware.

## Conversão de texto para fala
<!-- anchor: text-to-speech -->

### Vozes do Google e do OpenRouter

Adicionar o Google seleciona o Gemini Flash TTS para `TTS (Design de Voz)`. Adicionar o OpenRouter seleciona o Fish S2.1 Pro pago para `TTS (Clone de Voz)`, e preenche `TTS (Design de Voz)` com o Seed Audio 1.0 apenas quando esse slot estiver vazio. O OpenRouter nunca substitui um design do Gemini ou do Vertex que você já tenha escolhido, permitindo que ambos os provedores permaneçam ativos juntos. Se você adicionou o OpenRouter antes do Seed estar disponível, seu slot de Design permanecerá vazio até que você escolha o Seed. Adicionar a chave do OpenRouter novamente também preenche um slot de Design vazio com o Seed, inclusive um que você tenha limpado de propósito. O Flash-Lite e o Fish gratuito exigem seleção explícita de modelo; a disponibilidade e as cotas do provedor ainda se aplicam. Use `/config` > Modelos > Trocar Modelos para alterar ou limpar qualquer um dos slots.
As seleções pessoais e seus controles de ligar/desligar ficam em `/personal config` > Modelos > Trocar Modelos. Desativar um modo pessoal permite que esse modo use a seleção do servidor enquanto o outro permanece ativo.

Use uma chave de API para o provedor no mesmo escopo da seleção. Uma assinatura de chat por si só não concede acesso à API. O [nível gratuito de API](https://ai.google.dev/gemini-api/docs/pricing) do Gemini possui cotas de projeto e requisitos de elegibilidade; verifique o acesso no AI Studio. O Fish gratuito é um código de modelo separado, `fish-audio/s2.1-pro-free:free`, e deve ser selecionado explicitamente. Uma falha no modelo gratuito pessoal ainda pode recorrer à seleção paga do servidor quando o Fallback com o Modelo do Servidor estiver ativado.

Em `/config` > `Persona` > `Voz`, escolha `Descrever Voz` para salvar uma descrição de até 1.000 caracteres. Você pode redigi-la antes de escolher um modelo. Para usar o Fish ou um modelo de clonagem local, escolha **+ Adicionar Amostra** na lista de vozes em `/config` > `Persona` > `Voz` para enviar uma referência e atribuí-la à persona em uma única etapa, ou gerencie toda a biblioteca em `/config` > `Modelos` > `Parâmetros TTS e Vozes`. Ambas as entradas permanecem salvas ao trocar de provedor.

Cada fonte de voz precisa de um modelo compatível. Quando as duas estão disponíveis, a TomoriBot
tenta usar o áudio de referência primeiro por padrão. Para dar preferência à descrição, abra
`/config` > `Persona` > `Voz` > `Priorizar Fonte de Voz` e escolha `Design de Voz`.

Se a TomoriBot não conseguir ler o áudio de referência ou se o provedor de clonagem falhar, ela pode
tentar usar a descrição salva uma vez. Os provedores podem cobrar pelas duas tentativas. Se você
escolher uma fonte ou um modelo explicitamente, a TomoriBot não fará essa troca.

Execute `/generate voice-message` para inserir um roteiro curto, ou peça à persona para enviar uma mensagem de voz. O comando também aceita uma descrição única ou o upload de uma referência. Uma persona envia no máximo uma mensagem de voz por resposta.

O parâmetro opcional `model` escolhe um modelo de fala compatível ou endpoint do servidor para esta mensagem.
Entradas pessoais mostram `(via provedor pessoal)`. Ele mantém seus padrões salvos, e uma seleção explícita
de modelo não recorre a outro modelo caso a geração falhe. Deixe em branco para o roteamento normal.

Descrições salvas reutilizam uma identidade de voz do Gemini; edições a aposentam. Descrições avulsas criam uma identidade temporária que o bot exclui após a geração. Falhas na limpeza são tentadas novamente quando essas credenciais forem reutilizadas; os administradores podem precisar remover vozes no console do provedor após falhas ou tempos limite ambíguos.
Os cartões de persona exportados em PNG e JSON incluem a descrição e a prioridade da voz. As gravações de referência e as identidades de voz remotas ficam de fora. O Google armazena a identidade projetada no projeto da API. A clonagem por áudio de referência do Gemini está adiada até que o bot possa coletar gravações de consentimento.

O Seed Audio funciona de forma diferente do Gemini. Ele constrói a voz a partir da descrição toda vez que fala, portanto a mesma descrição pode soar um pouco diferente de uma mensagem para outra. Se você precisa de uma voz que permaneça sempre idêntica, use o Gemini ou uma amostra de referência. O Seed funciona melhor em inglês e chinês e gera no máximo dois minutos de áudio por mensagem, então seus roteiros param em 1.100 caracteres. A descrição, quaisquer instruções de entonação e o roteiro também compartilham um total de 2.048 caracteres, de modo que uma descrição longa deixa menos espaço para o roteiro. Um roteiro que não couber será recusado antes do envio, e o bot solicitará que você o encurte.
No OpenRouter, a cobrança do Fish depende do número de bytes do texto em UTF-8. O Seed Audio é cobrado por segundo de áudio e o Qwen Next, por token. Para mudar para o Gemini ou limpar o slot, use `/config` > Modelos > Trocar Modelos.

Falhas de fala pessoais seguem a configuração de Fallback com o Modelo do Servidor e as permissões do servidor. Um fallback bem-sucedido é informado no recibo do comando. Os provedores podem faturar trabalhos que falharam ou foram cancelados; limites de roteiro e áudio não definem um teto de gastos.

### ElevenLabs

Adicione uma chave em `/providers` para selecionar `eleven_v4` para Clone de Voz. Você também pode escolher `eleven_v4_turbo` (mais rápido e com metade dos créditos por caractere), `eleven_v3` ou `eleven_multilingual_v2` (para vozes ajustadas antes do v3). Os modelos v3 e v4 interpretam instruções entre colchetes como `[whispers]`; o `eleven_multilingual_v2` as remove antes de falar. Configure modelos em `/config` > `Modelos` > `Trocar Modelos`, ou adicione sua chave em `/personal providers` e escolha modelos pessoais em `/personal config`. Falhas pessoais podem recorrer ao modelo do servidor quando o fallback estiver ativado. Uma seleção avulsa explícita não recorre a outro modelo.

Uma voz de persona de outra conta usa a chave do servidor se o fallback estiver ativado. Ao trocar o modelo de Clone, as personas ainda podem usar a voz ElevenLabs se os modelos selecionados não puderem usar sua amostra ou descrição. Remova a chave ElevenLabs em `/providers` para impedir essas solicitações na conta do servidor.

O ElevenLabs também pode falar com uma amostra salva da persona. Atribua a amostra da biblioteca de vozes e selecione ElevenLabs para Clone. A primeira solicitação cria uma voz na conta da chave usada. Isso exige clonagem instantânea de voz e um espaço de voz livre. Personas que compartilham uma amostra reutilizam o mesmo clone nessa conta. A pessoa proprietária da conta pode baixar o clipe no ElevenLabs.

Para importar um clone instantâneo existente, selecione um modelo ElevenLabs para Clone de Voz em `/config` > `Modelos` > `Trocar Modelos`. Abra `Parâmetros TTS e Vozes` e selecione `Importar do ElevenLabs`. A conta ElevenLabs do espaço de trabalho deve ser proprietária do clone. A importação une os clipes enviados em uma amostra da biblioteca. Atribua essa amostra a uma persona para usá-la com outro modelo de Clone.

### Motores locais de clonagem de voz (hospedagem própria)

Em instâncias auto-hospedadas, você pode executar um servidor local de clone de voz. O fluxo de trabalho: inicie o servidor, registre sua conexão e modelo em `/providers` e selecione-o em `/providers`. A clonagem local requer uma amostra de referência. Escolha **+ Adicionar Amostra** na lista de vozes em `/config` > `Persona` > `Voz` para enviar uma e atribuí-la a essa persona em uma única etapa, ou gerencie toda a biblioteca em `/config` > `Modelos` > `Parâmetros TTS e Vozes`. Qualquer formato de áudio é aceito (convertido automaticamente para WAV mono); Clipes de 10 a 20 segundos sem música de fundo funcionam melhor.

Cada mecanismo tem seu próprio guia de configuração:

- [Chatterbox-Turbo/Nano](/pt-BR/self-hosting/local-endpoints/text-to-speech/chatterbox/): clonagem rápida de voz em inglês com tags de emoção como `[laugh]`.
- [Qwen3-TTS](/pt-BR/self-hosting/local-endpoints/text-to-speech/qwen3tts/): multilíngue (10 idiomas) mais um modo VoiceDesign em linguagem natural.
- [MOSS-TTS](/pt-BR/self-hosting/local-endpoints/text-to-speech/moss/): clonagem multilíngue e design de voz em inglês ou chinês.
- [IrodoriTTS](/pt-BR/self-hosting/local-endpoints/text-to-speech/irodoritts/): mecanismo especializado em japonês que lê emojis como sinais de emoção.

Consulte a [tabela de comparação de conversão de texto em fala](/pt-BR/self-hosting/local-endpoints/text-to-speech/) para obter orientação sobre hardware e a lista completa de mecanismos.

## Fala para texto
<!-- anchor: speech-to-text -->

Um modelo de transcrição transforma anexos de áudio em texto que a TomoriBot pode usar na conversa. Escolha-o separadamente do TTS em `/config` > `Modelos` > `Trocar Modelos` selecionando um provedor e depois um modelo. Escolha `- Nenhum Modelo` para interromper a transcrição na chave do servidor. Google, Vertex AI, OpenRouter e ElevenLabs oferecem modelos de transcrição hospedados, e adicionar uma de suas chaves escolhe seu modelo padrão quando nada mais estiver transcrevendo ainda. O OpenRouter lista muitos modelos de transcrição; registre qualquer um deles pelo seu ID de modelo em `/providers`. O ElevenLabs oferece `scribe_v3` (padrão) e o modelo anterior `scribe_v2`. Endpoints personalizados de transcrição estão disponíveis apenas no servidor. Para opções locais, consulte os [guias de Fala para Texto](/self-hosting/local-endpoints/speech-to-text/).

Você também pode escolher um modelo de transcrição pessoal em `/personal config`. Suas próprias mensagens de voz usarão sua chave primeiro e recorrerão ao modelo do servidor se o fallback do servidor estiver ativado. A transcrição hospedada é cobrada pelo provedor para cada mensagem de voz que transcreve.

As transcrições ficam desativadas por padrão, e o texto ainda chega ao contexto da conversa. Ative
`Transcrições de Fala` em `/config` > `Comportamento` > `Comportamento de Avisos` para postá-las
no chat. Enquanto estiverem desativadas, a TomoriBot lembra cada transcrição por duas horas, então
uma mensagem de voz que ainda esteja no chat recente depois disso, ou após uma reinicialização, é
transcrita e cobrada novamente.
