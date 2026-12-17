---
title: "Voz: TTS & STT"
sidebar:
  order: 3
---

A TomoriBot pode conversar com você em um canal de voz do servidor, enviar mensagens de voz e transcrever anexos de áudio. A conversão de texto em fala (TTS) dá voz à persona. A conversão de fala em texto (STT) transforma seu áudio em palavras que a persona usa para responder.

## Converse em um canal de voz
<!-- anchor: talk-in-a-voice-channel -->

Se a persona começar a repetir frases ou responder de forma estranha, qualquer pessoa na chamada pode usar `/voice refresh`. Ela esquece a conversa anterior, incluindo a saudação inicial, e aguarda sua próxima fala ou mensagem. O comando também limpa a memória de curto prazo do canal de voz, incluindo conversas que outros chats de texto poderiam recuperar, e publica uma confirmação no canal onde foi executado.

### Converse individualmente com Gemini Live

Entre sozinho em um canal de voz e escolha `Live (Gemini, uma pessoa)` em `/voice join`. O Gemini ouve seu microfone e responde em voz alta como a persona principal. O bot precisa de `Mensagens e Chat de Voz` ativado e de permissão para ver, conectar, falar e enviar mensagens no canal. Aguarde o aviso de escuta antes de falar. Você pode interromper uma resposta ou digitar com `/voice say`.

Ative o Google como provedor pessoal de texto para usar sua chave Gemini Developer API. Uma chave Google do servidor pode pagar quando o servidor e suas configurações pessoais permitirem. O projeto pagador precisa ter acesso ao Gemini 4 Live. Para escolher uma predefinição, abra `/config` > `Persona` > `Voz` > `Voz Live`. Deixe o nome em branco para usar o padrão do Google.

O Live mantém a conversa na conexão. Ferramentas, legendas e memórias da chamada ficam desativadas. Use `/voice leave` para terminar. A chamada também termina se você sair, outra pessoa entrar ou o bot for movido.

Para obter um relatório de tempos, conceda ao bot `Anexar arquivos` no canal e inicie com `/voice join mode:Live diagnostics:True`. Ao terminar a chamada, procure `voice-latency.md` no chat do canal. Compare o atraso após o último pacote do microfone, a espera pelo primeiro áudio do Gemini e o tempo até o bot enviar o primeiro pacote de resposta ao Discord. O relatório também mostra o buffer de áudio, interrupções e os tokens informados pelo Gemini. Somente um cliente que ouve pode medir quando a primeira palavra chega aos alto-falantes.

### Configure o servidor

Chamadas nos modos padrão e mínimo usam modelos separados para transcrição, resposta e fala.

1. Em `/providers`, adicione as credenciais ou endpoints desejados. Em `/config` > `Modelos` > `Trocar Modelos`, selecione um modelo de resposta, um de `Fala para Texto` que entenda seu idioma e um modelo compatível de `TTS (Design de Voz)` ou `TTS (Clone de Voz)`. Você pode combinar serviços hospedados e locais.
2. Em `/config` > `Persona` > `Voz`, escolha a persona principal e salve uma descrição, amostra de referência ou voz nomeada compatível com o modelo de fala. A persona usa as configurações normais do modelo de resposta, incluindo uma substituição própria.
3. Em `/config` > `Plugins` > `Ferramentas Disponíveis`, ative `Mensagens e Chat de Voz`. A configuração permite mensagens e chamadas de voz.
4. Conceda ao bot `Ver canal`, `Conectar`, `Falar` e `Enviar mensagens` no canal de voz. Para transcrições escritas, conceda também `Gerenciar webhooks`.

Membros podem adicionar provedores pessoais compatíveis em `/personal providers` e selecionar modelos em `/personal config` > `Modelos`. A TomoriBot verifica os modelos e chaves disponíveis para cada pessoa. Se o servidor exigir chaves pessoais, configure os modelos necessários antes de entrar. Quando chaves do servidor forem permitidas, falhas pessoais podem recorrer a elas conforme suas configurações.

### Inicie, mova ou encerre uma chamada

Escolha `Padrão (mais lento, mas tem acesso à busca na web e outros recursos)` ou `Mínimo (mais rápido, mas sem ferramentas)` em `/voice join`. Use `channel` para enviar a TomoriBot a um canal de voz mesmo quando você estiver fora da chamada. Se omitir `channel`, permaneça no seu canal de voz até o fim da preparação. Se não houver ninguém para ouvir, a TomoriBot pula a saudação inicial. A resposta privada lista o que precisa ser corrigido. Preparar os modelos de resposta, transcrição e fala pode consumir cota ou créditos do provedor. A resposta informa quando o bot está pronto e se a chamada usa transcrições, modo mínimo ou diagnóstico de latência.

Se você convidar a TomoriBot com privacidade `Nenhum`, a saudação inicial pode mencionar uma atividade compartilhada no Discord, como sua música atual no Spotify. Ela verifica essa atividade uma vez ao iniciar a chamada.

Quando estiver pronta, você pode falar sem palavra de ativação ou digitar com `/voice say` durante a chamada. Enquanto a TomoriBot estiver ocupada, a solicitação elegível mais recente de `/voice say` aguarda. As regras de canal e bloqueios do servidor se aplicam.

Quando alguém entra em uma chamada silenciosa, a persona cumprimenta essa pessoa pelo nome. Se você falar primeiro ou entrar durante uma conversa, ela pode dar as boas-vindas na próxima resposta. Você pode interromper a saudação como qualquer outra resposta.

Se alguém no canal usar privacidade `Completo`, a TomoriBot recusa a chamada. Se alguém com privacidade `Completo` entrar em uma chamada ativa, ela sai. Pessoas com privacidade `Parcial` podem participar. Saia do canal antes de alterar a privacidade em `/personal config`.

`Transcrições de Fala` fica desativado por padrão em `/config` > `Comportamento` > `Comportamento de Avisos`. Desativar a opção interrompe novas legendas e respostas escritas na chamada. Se a chamada começou com transcrições desativadas, inicie outra ou mude de canal após ativá-las. A persona responde em voz alta usando a conversa recente, por padrão seis turnos de fala. A administração pode alterar essa janela em `/config` > `Modelos` > `Parâmetros TTS e Vozes`.

Enquanto puder ouvir a chamada, mencione a persona principal, responda a ela ou use suas palavras-gatilho em qualquer canal de texto ou tópico do servidor. Ela responde em voz alta e pode ver imagens, vídeos e GIFs na sua mensagem e na mensagem respondida, se o modelo permitir. Ela sabe onde você digitou. No modo padrão, também pode usar publicações recentes desse canal quando todos na chamada puderem lê-las. Com `Transcrições de Fala` ativado, a resposta aparece no chat do canal de voz, a menos que use histórico restrito. Se não puder falar, ela responde no canal original. Pessoas fora da chamada ainda podem conversar por texto. Ela pode dizer que está em uma chamada, sem nomear canais privados ou participantes.

Quando você estiver fora de todos os canais de voz do servidor, pode pedir à persona principal para transmitir uma mensagem à chamada, por exemplo: "Mirri, avise às pessoas na sua chamada que o jantar está pronto". Isso funciona nos modos Padrão e Mínimo com Mensagens entre Canais ativadas. Você precisa ter permissão para entrar e falar no canal. Se a chamada estiver ocupada, ela espera uma pausa. A resposta em texto informa se ela terminou de falar.

Peça à persona para pesquisar durante a chamada quando o servidor permitir busca na web e o modelo aceitar ferramentas. Ela pode pesquisar, ler páginas e falar uma frase curta enquanto procura. Links e citações podem aparecer nas respostas escritas. Os avisos de busca e leitura vão para o chat de voz quando há transcrições; caso contrário, vão para o canal de logs se houver um e a privacidade do canal permitir.

Com mensagens entre canais ativadas, você pode dizer "Acabei de publicar uma foto de gato no geral". A persona pode pedir que aguarde, ler até 10 publicações recentes e reagir a imagens ou vídeos se o modelo permitir. Sem nome de canal, ela pode usar sua publicação mais recente ainda em cache no Discord. Se vários nomes forem parecidos, ela perguntará qual você quis dizer. Ela só lê um canal privado quando todos na chamada têm acesso e não inclui a resposta em legendas ou memória da chamada. Reabra tópicos privados arquivados antes de consultá-los.

Você também pode dizer "Envie uma mensagem no geral dando oi". A persona pode publicar em um canal público ou tópico público ativo onde vocês dois possam enviar mensagens. Isso funciona com transcrições desativadas. Diga "geral" para um nome como ┣-️💬geral.

Peça um [lembrete ou tarefa](/features/capabilities/scheduled-tasks/) durante a chamada. A persona fala quando chegar a hora se a mesma chamada estiver ativa e você puder ouvir. Sem resposta ao lembrete, ela verifica novamente após 10 segundos. Fale ou use `/voice say` para interromper as verificações. Se você sair antes de responder, o lembrete vai para o chat do canal de voz original.

A TomoriBot pode salvar respostas ouvidas na memória de curto prazo do canal mesmo com `Transcrições de Fala` desativado. Após a chamada, ela pode salvar [memórias de longo prazo](/features/knowledge/memory/long-term-memory/) se o servidor permitir. A confirmação vai ao canal de logs, se houver um e a privacidade dos canais permitir.

Use `/voice leave` para encerrar. Para mover a chamada, escolha `channel` e `mode` em `/voice join`. Com ferramentas de voz ativadas, você também pode pedir à persona para desligar. Participantes podem usar esses controles. Moderadores com `Mover membros` no canal atual ou `Gerenciar servidor` podem usá-los de fora da chamada. Uma mudança permitida leva a conversa recente para o novo canal. As mesmas verificações se aplicam quando um moderador move o bot pelos controles de voz do Discord. Desconectar o bot encerra a chamada. Legendas anteriores permanecem no canal original. Uma chamada nova após saída ou reinicialização começa com histórico vazio. Se a mudança pelo comando falhar, a TomoriBot tenta voltar ao canal original e informa o resultado na resposta privada.

No modo padrão, modelos com suporte a ferramentas podem usar as ferramentas ativadas, como busca na web. O modo mínimo dispensa ferramentas e buscas em documentos do servidor. Ambos usam a conversa recente da chamada e deixam perfis do Discord, listas de lembretes pendentes e memória de curto prazo salva fora das respostas faladas. Ao falar ou acionar resposta de voz por texto, somente suas memórias pessoais elegíveis são usadas. Os exemplos de diálogo da persona orientam a saudação inicial e frases de voz preparadas. Respostas faladas usam o histórico da chamada sem esses exemplos. Recompensas e punições salvas não entram nos prompts da chamada.

Nos dois modos, a saudação e as respostas faladas solicitam pensamento desativado. Modelos que exigem pensamento usam o menor esforço disponível. O chat digitado continua usando seu nível salvo.

Use `stay:true` ao entrar no modo Padrão ou Mínimo para manter a TomoriBot conectada depois que todos saírem. Ao mover a chamada, essa configuração permanece, a menos que você defina `stay` explicitamente. Com o padrão `stay:false`, a TomoriBot sai após cinco minutos com apenas bots no canal. Pessoas silenciosas ou mutadas contam como participantes. Após uma hora sem conversa, a persona verifica se alguém ainda está lá e repete a cada hora sem resposta. Essas verificações contam para a cota de texto quando usam a chave do servidor e aparecem no chat de voz quando `Transcrições de Fala` está ativado.

Use `/voice join diagnostics:true` para um relatório de latência e conceda `Anexar arquivos` ao bot no canal. Ao mover ou sair, ele publica um arquivo Markdown no canal anterior com até 100 turnos recentes. Comece pelo tempo entre o último pacote do microfone e o primeiro pacote de resposta enviado. Para a primeira palavra audível, meça em um cliente Discord que esteja ouvindo. O relatório também lista modelos, vazão e modo mínimo, sem texto da conversa ou nomes. O diagnóstico começa desativado em cada chamada e acompanha mudanças de canal, a menos que você escolha outro valor em `/voice join`.

### Resolva problemas de entrada ou resposta

- **A entrada lista configurações ausentes.** Siga o aviso privado, confira se há vaga no canal e se você ou o bot não estão silenciados pelo servidor.
- **Um modelo falha ou demora na preparação.** Confira modelo, chave e cota ou créditos. Para voz de referência, confira os requisitos de amostra e transcrição do motor. Inicie serviços locais, aguarde que estejam prontos e tente novamente. Uma falha de configuração ou preparação mantém a chamada ativa que já funcionava.
- **O texto funciona, mas o microfone não.** Continue com `/voice say`. Confira a detecção do microfone no Discord, sua privacidade e o suporte ao idioma no modelo de STT. Endpoints STT compatíveis com OpenAI podem usar um idioma sugerido opcional, conforme o suporte do motor.
- **A persona demora a falar ou soa sem expressão.** Vozes com streaming compatível podem tocar enquanto a frase ainda é sintetizada. Outras terminam uma frase antes da reprodução. As indicações de fala disponíveis dependem do modelo e modo escolhidos.

Para um bot local, consulte [solução de problemas de voz no Docker](/self-hosting/docker-compose/#voice-troubleshooting). No bot hospedado com serviços próprios, registre endpoints acessíveis por HTTPS público. Consulte os [perfis de acesso remoto](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Conversão de texto para fala
<!-- anchor: text-to-speech -->

Peça a uma persona para enviar uma mensagem de voz ou use `/generate voice-message`. A permissão `Mensagens e Chat de Voz` fica em `/config` > `Plugins` > `Ferramentas Disponíveis`. Configure a voz em `/config` > `Persona` > `Voz`.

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

Um servidor de fala compatível com OpenAI pode fornecer vozes nomeadas. Selecione seu endpoint no espaço `Clone de Voz` e informe o nome da voz em `/config` > `Persona` > `Voz`.

Para ZONOS3-Mini, escolha `openai-compatible-tts` em `/providers`. A TomoriBot detecta o servidor ao salvar a conexão, e você pode escolher qualquer nome para o modelo de fala. Escolha uma amostra de referência em `/config` > `Persona` > `Voz`. A TomoriBot registra o clipe no primeiro uso e reutiliza a voz nas solicitações seguintes. Consulte o [guia de configuração do ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/). Chamadas transmitem áudio PCM e mensagens de voz usam WAV.

### Motores locais de clonagem de voz (hospedagem própria)

Em instâncias auto-hospedadas, você pode executar um servidor local de clone de voz. O fluxo de trabalho: inicie o servidor, registre sua conexão e modelo em `/providers` e selecione-o em `/providers`. Para motores que clonam a partir de uma amostra de referência, envie uma amostra. Escolha **+ Adicionar Amostra** na lista de vozes em `/config` > `Persona` > `Voz` para enviar uma e atribuí-la a essa persona em uma única etapa, ou gerencie toda a biblioteca em `/config` > `Modelos` > `Parâmetros TTS e Vozes`. Qualquer formato de áudio é aceito (convertido automaticamente para WAV mono); Clipes de 10 a 20 segundos sem música de fundo funcionam melhor.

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

No chat de voz, ElevenLabs Scribe v3 e v2 e Google Gemini 3.5 Transcribe enviam áudio enquanto você fala. Endpoints personalizados compatíveis com OpenAI podem transmitir se suportarem transcrição manual em tempo real. Modelos hospedados ao vivo cobram a tarifa de tempo real de quem possui a chave pessoal ou do servidor usada. Vertex, OpenRouter e outros endpoints personalizados transcrevem cada segmento após uma pausa. Se o streaming falhar, a TomoriBot transcreve o segmento salvo pelo endpoint em lote.

As legendas de anexos de áudio e mensagens de voz ficam desativadas por padrão, mas a TomoriBot ainda usa transcrições bem-sucedidas na conversa. Ative `Transcrições de Fala` em `/config` > `Comportamento` > `Comportamento de Avisos` para publicá-las. Enquanto estiverem desativadas, a transcrição fica em cache por duas horas. Se a mensagem ainda estiver no histórico recente depois disso ou após reiniciar o bot, a transcrição poderá ser cobrada novamente.
