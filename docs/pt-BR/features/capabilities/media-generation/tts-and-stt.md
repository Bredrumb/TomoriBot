---
title: "Voz: TTS & STT"
sidebar:
  order: 3
---

A TomoriBot pode conversar com você em um canal de voz do servidor, enviar mensagens de voz e transcrever anexos de áudio. A conversão de texto em fala (TTS) dá voz à persona. A conversão de fala em texto (STT) transforma seu áudio em palavras que a persona usa para responder.

## Converse em um canal de voz
<!-- anchor: talk-in-a-voice-channel -->

Se a persona começar a repetir frases ou responder de forma estranha, qualquer pessoa na chamada pode usar `/voice refresh`. Ela esquece a conversa anterior, incluindo a saudação inicial, e aguarda sua próxima fala ou mensagem. O comando também limpa a memória de curto prazo do canal de voz, incluindo conversas que outros chats de texto poderiam recuperar, e publica uma confirmação no canal onde foi executado.
A lista de bloqueio do servidor impede o uso de `/voice refresh` e `/voice leave`, inclusive pela moderação.

### Converse individualmente com Gemini Live

Entre sozinho em um canal de voz e escolha `Live (Gemini, uma pessoa)` em `/voice join`. O Gemini ouve seu microfone e responde em voz alta como a persona principal. O bot precisa de `Mensagens e Chat de Voz` ativado e de permissão para ver, conectar, falar e enviar mensagens no canal. Aguarde o aviso de escuta antes de falar. Você pode interromper uma resposta ou digitar com `/voice say`.

Ative o Google como provedor pessoal de texto para usar sua chave da Gemini Developer API. A chave do Google do servidor pode pagar pela chamada quando o servidor e suas configurações pessoais permitirem. O projeto que paga pela chamada precisa ter acesso ao Gemini Live 1. Para escolher uma predefinição de voz, abra `/config` > `Persona` > `Voz` e selecione `Escolher Voz Live`. Deixe o nome em branco para usar a voz padrão do Google.

Os diálogos de exemplo da persona orientam cada resposta do Live, seja por voz ou por texto. O Gemini inclui os exemplos no custo de cada turno. Mantenha seus exemplos favoritos no topo da lista para que caibam no limite de 8.000 caracteres. Se editar os exemplos durante uma chamada, use `/voice refresh` para carregar as mudanças e limpar a conversa.

O Live também tem acesso às memórias da persona sobre o servidor e às suas memórias pessoais elegíveis. Elas também entram no custo de cada turno. As memórias salvas durante a chamada são carregadas após `/voice refresh` ou na sua próxima chamada.

Com as ferramentas ativadas, você pode pedir ao Gemini para pesquisar na web, ler uma URL, criar um lembrete, ler mensagens recentes de um canal do Discord, publicar em um canal ou desligar. As configurações de ferramentas do servidor e as permissões do Discord se aplicam. No `Modo de Ferramenta Deliberada`, o gatilho funciona por voz ou digitando com `/voice say`. Depois que o Gemini ler um canal privado, use `/voice refresh` para limpar a conversa antes de pedir que ele publique em outro lugar.

O Live mantém a conversa na conexão. Com `Transcrições de Fala` ativado, o que você diz e a parte de cada resposta que você ouviu aparecem no chat do canal. A TomoriBot pode salvar memórias de longo prazo da chamada quando o modelo de texto usado para voz for pago da mesma forma que o Live, por exemplo, se ambos usarem suas chaves pessoais. Use `/voice leave` para encerrar. A chamada também termina se você sair, outra pessoa entrar ou o bot mudar de canal.

Para obter um relatório de tempos, conceda ao bot `Anexar arquivos` no canal e inicie com `/voice join mode:Live diagnostics:True`. Ao terminar a chamada, procure `voice-latency.md` no chat do canal. Compare o atraso após o último pacote do microfone, a espera pelo primeiro áudio do Gemini e o tempo até o bot enviar o primeiro pacote de resposta ao Discord. O relatório também mostra o buffer de áudio, interrupções e os tokens informados pelo Gemini. Somente um cliente que ouve pode medir quando a primeira palavra chega aos alto-falantes.

### Configure o servidor

Chamadas nos modos padrão e mínimo usam modelos separados para transcrição, resposta e fala.

1. Em `/providers`, adicione as credenciais ou endpoints desejados. Em `/config` > `Modelos` > `Trocar Modelos`, selecione um modelo de resposta, um de `Fala para Texto` que entenda seu idioma e um modelo compatível de `TTS (Design de Voz)` ou `TTS (Clone de Voz)`. Você pode combinar serviços hospedados e locais.
2. Em `/config` > `Persona` > `Voz`, escolha a persona principal e salve uma descrição, amostra de referência ou voz nomeada compatível com o modelo de fala. A persona usa as configurações normais do modelo de resposta, incluindo uma substituição própria.
3. Em `/config` > `Plugins` > `Ferramentas Disponíveis`, ative `Mensagens e Chat de Voz`. A configuração permite mensagens e chamadas de voz.
4. Conceda ao bot `Ver canal`, `Conectar`, `Falar` e `Enviar mensagens` no canal de voz. Para transcrições escritas, conceda também `Gerenciar webhooks`.

Membros podem adicionar provedores pessoais compatíveis em `/personal providers` e selecionar modelos em `/personal config` > `Modelos`. A TomoriBot verifica os modelos e chaves disponíveis para cada pessoa. Se o servidor exigir chaves pessoais, configure os modelos necessários antes de entrar. Quando chaves do servidor forem permitidas, falhas pessoais podem recorrer a elas conforme suas configurações.

### Inicie, mova ou encerre uma chamada

Escolha `Padrão (mais lento, mas tem acesso à busca na web e outros recursos)` ou `Mínimo (mais rápido, mas sem ferramentas)` em `/voice join`. Use `channel` para enviar a TomoriBot a um canal de voz mesmo quando você estiver fora da chamada. Se omitir `channel`, permaneça no seu canal de voz até o fim da preparação. Se não houver ninguém para ouvir, a TomoriBot pula a saudação inicial. Mesmo assim, ela verifica os modelos de resposta, transcrição e fala. A preparação de modelos hospedados pode consumir cota ou créditos do provedor. A resposta privada informa quando a TomoriBot está pronta e se a chamada usa transcrições, modo mínimo ou diagnóstico de latência.

Se você convidar a TomoriBot com privacidade `Nenhum`, a saudação inicial pode mencionar uma atividade compartilhada no Discord, como sua música atual no Spotify. Ela verifica essa atividade uma vez ao iniciar a chamada.

Quando estiver a sós com a TomoriBot, você pode falar sem usar uma palavra-gatilho. Ela pode começar a responder durante uma pausa curta. Se precisar de mais tempo, diga "hold on" ou "ちょっと待って".

Em grupo, diga o nome da persona no começo ou no fim da pergunta. Experimente "Mirri, o que você acha?" ou "ミリちゃん、どう思う？". Você pode continuar sem repetir o nome por cerca de seis segundos após a resposta, ou oito se ela fizer uma pergunta. Diga o nome dela de novo se ela não ouvir a continuação ou se você quiser que ela use uma ferramenta. Ela pode usar conversas paralelas como contexto durante a chamada, mesmo quando fica em silêncio. Pessoas com o microfone silenciado contam como parte do grupo. Quem desativou o áudio de saída fica de fora.

Nos modos Padrão e Mínimo, a persona pode puxar assunto durante uma pausa. Qualquer pessoa pode responder na hora, sem dizer o nome dela. Ela espera mais em grupo e conforme a chamada se prolonga. Depois de uma conversa animada, pode falar mais cedo e retomar o mesmo assunto. Se ninguém responder, ela espera alguém falar antes de tentar de novo. Diga "be quiet" para pausar os toques até voltar a falar com ela.

Use `nudges:false` em `/voice join` para desativar os assuntos espontâneos nessa chamada. A opção acompanha a chamada quando você a move, salvo se você a alterar. Saudações e lembretes continuam funcionando. A [`Loquacidade`](/features/chatting-personality/natural-nudges/) afeta quanto tempo a persona espera e com que frequência ela fala. `Silenciosa` desativa os toques de voz. Os toques podem usar os créditos de texto e fala da última pessoa elegível que falou ou de outra pessoa que esteja ouvindo. Eles aparecem no chat do canal de voz quando `Transcrições de Fala` está ativado.

Você também pode digitar com `/voice say` de dentro da chamada. A mensagem vai para o bot selecionado. Enquanto ele estiver ocupado, a solicitação elegível mais recente aguarda. As regras de canal e os bloqueios do servidor se aplicam.

Para convidar duas contas da TomoriBot, execute `/voice join` em cada uma e selecione a outra conta em `whitelist_bot`. Escolha Padrão ou Mínimo. Dê nomes diferentes às duas para poder chamar uma de cada vez. Cada uma pode responder à outra até quatro vezes antes de esperar por você. Elas podem reagir brevemente enquanto a outra fala. Diga "guys, stop" ou "二人とも待って" para pausar a conversa. Chame uma pelo nome para perguntar algo ou diga "go on" para deixá-las continuar. As duas decidem quando falar de forma independente, então ainda podem falar ao mesmo tempo ou perder uma deixa.

Quando outra pessoa entra, a persona dá as boas-vindas. Se alguém sair durante a conversa, a persona fica sabendo no turno seguinte. Em uma chamada silenciosa, ela pode reagir à presença de quem ficou. Você pode interrompê-la como de costume.

Se alguém no canal usar privacidade `Completo`, a TomoriBot recusa a chamada. Se alguém com privacidade `Completo` entrar em uma chamada ativa, ela sai. Pessoas com privacidade `Parcial` podem participar. Saia do canal antes de alterar a privacidade em `/personal config`.

`Transcrições de Fala` fica desativado por padrão em `/config` > `Comportamento` > `Comportamento de Avisos`. Desativar a opção interrompe novas legendas e respostas escritas na chamada. Se a chamada começou com transcrições desativadas, inicie outra ou mude de canal após ativá-las. A persona responde em voz alta usando a conversa recente, por padrão seis turnos de fala. A administração pode alterar essa janela em `/config` > `Modelos` > `Parâmetros TTS e Vozes`.

Enquanto puder ouvir a chamada, mencione a persona principal, responda a ela ou use suas palavras-gatilho em qualquer canal de texto ou tópico do servidor. Ela responde em voz alta e pode ver imagens, vídeos e GIFs na sua mensagem e na mensagem respondida, se o modelo permitir. Ela sabe onde você digitou. No modo padrão, também pode usar publicações recentes desse canal quando todos na chamada puderem lê-las. Com `Transcrições de Fala` ativado, a resposta aparece no chat do canal de voz, a menos que use histórico restrito. Se não puder falar, ela responde no canal original. Pessoas fora da chamada ainda podem conversar por texto. Ela pode dizer que está em uma chamada, sem nomear canais privados ou participantes.

Quando você estiver fora de todos os canais de voz do servidor, pode pedir à persona principal para transmitir uma mensagem à chamada. Por exemplo, "Mirri, avise às pessoas na sua chamada que o jantar está pronto". Ela recebe seu pedido e seu nome de exibição, além do nome do canal de origem quando ele é público. Ela usa a conversa da chamada para escolher o que dizer. Isso funciona nos modos Padrão e Mínimo com Mensagens entre Canais ativadas e respostas de voz pagas pelo servidor. Você precisa ter permissão para entrar e falar no canal. Se a chamada estiver ocupada, ela espera uma pausa. A resposta em texto informa se ela terminou de falar.

Peça à persona para pesquisar durante a chamada quando o servidor permitir busca na web e o modelo aceitar ferramentas. Ela pode pesquisar, ler páginas e falar uma frase curta enquanto procura. Links e citações podem aparecer nas respostas escritas. Os avisos de busca e leitura vão para o chat de voz quando há transcrições; caso contrário, vão para o canal de logs se houver um e a privacidade do canal permitir.

Com mensagens entre canais ativadas, você pode dizer "Mirri, acabei de publicar uma foto de gato no geral". A persona pode pedir que aguarde, ler até 10 publicações recentes e reagir a imagens ou vídeos se o modelo permitir. Sem nome de canal, ela pode usar sua publicação mais recente ainda em cache no Discord. Se vários nomes forem parecidos, ela perguntará qual você quis dizer. Ela só lê um canal privado quando todos na chamada têm acesso e não inclui a resposta em legendas ou memória da chamada. Reabra tópicos privados arquivados antes de consultá-los.

Você também pode dizer "Mirri, envie uma mensagem no geral dando oi". A persona pode publicar em um canal público ou tópico público ativo onde vocês dois possam enviar mensagens. Isso funciona com transcrições desativadas. Diga "geral" para um nome como ┣-️💬geral.

Peça um [lembrete ou tarefa](/features/capabilities/scheduled-tasks/) durante a chamada. A persona fala quando chegar a hora se a mesma chamada estiver ativa e você puder ouvir. Sem resposta ao lembrete, ela verifica novamente após 10 segundos. Fale ou use `/voice say` para interromper as verificações. Se você sair antes de responder, o lembrete vai para o chat do canal de voz original.

A TomoriBot pode salvar respostas ouvidas na memória de curto prazo do canal mesmo com `Transcrições de Fala` desativado. Após a chamada, ela pode salvar [memórias de longo prazo](/features/knowledge/memory/long-term-memory/) se o servidor permitir salvamento automático. A confirmação vai ao canal de logs, se houver um e a privacidade dos canais permitir.

Use `/voice leave` para encerrar. Para mover a chamada, escolha `channel` e `mode` em `/voice join`. Com ferramentas de voz ativadas, você também pode pedir à persona para desligar. Participantes podem usar esses controles. Moderadores com `Mover membros` no canal atual ou `Gerenciar servidor` podem usá-los de fora da chamada. Uma mudança permitida leva a conversa recente para o novo canal. As mesmas verificações se aplicam quando um moderador move o bot pelos controles de voz do Discord. Desconectar o bot encerra a chamada. Legendas anteriores permanecem no canal original. Uma chamada nova após saída ou reinicialização começa com histórico vazio. Se a mudança pelo comando falhar, a TomoriBot tenta voltar ao canal original e informa o resultado na resposta privada.

No modo padrão, modelos com suporte a ferramentas podem usar as ferramentas ativadas, como busca na web. O modo mínimo dispensa ferramentas e buscas em documentos do servidor. Ambos usam a conversa recente da chamada e deixam perfis do Discord, listas de lembretes pendentes e memória de curto prazo salva fora das respostas faladas. Ao falar ou acionar resposta de voz por texto, somente suas memórias pessoais elegíveis são usadas. Os exemplos de diálogo da persona orientam a saudação inicial e frases de voz preparadas. Respostas faladas usam o histórico da chamada sem esses exemplos. Recompensas e punições salvas não entram nos prompts da chamada.

Nos dois modos, a saudação e as respostas faladas solicitam pensamento desativado. Modelos que exigem pensamento usam o menor esforço disponível. O chat digitado continua usando seu nível salvo.

Use `stay:true` ao entrar no modo Padrão ou Mínimo para manter a TomoriBot conectada depois que todos saírem. Ao mover a chamada, essa configuração permanece, a menos que você defina `stay` explicitamente. Com o padrão `stay:false`, a TomoriBot sai após cinco minutos com apenas bots no canal. Pessoas em silêncio ou com o microfone silenciado contam como participantes. Com qualquer uma das opções, a TomoriBot pode retomar a conversa após uma falha temporária de rede se o Discord ainda mostrar o bot no mesmo canal. Ela verifica a privacidade de todos novamente antes de voltar a ouvir.

Use `/voice join diagnostics:true` para um relatório de latência e conceda `Anexar arquivos` ao bot no canal. Ao mover ou sair, ele publica um arquivo Markdown no canal anterior com até 100 turnos recentes. O relatório mede o tempo até o primeiro pacote de resposta a partir do último pacote do microfone e a partir do último pacote antes dos pacotes de silêncio enviados pelo Discord. Para medir quando a primeira palavra é audível, use um cliente do Discord que esteja ouvindo a chamada. O relatório também lista os modelos usados, a vazão e o uso do modo Mínimo. O texto da conversa e os nomes ficam de fora. O diagnóstico começa desativado em cada chamada e acompanha mudanças de canal, a menos que você escolha outro valor em `/voice join`.

### Resolva problemas de entrada ou resposta

- **A entrada lista configurações ausentes.** Siga o aviso privado, confira se há vaga no canal e se você ou o bot não estão silenciados pelo servidor.
- **Um modelo falha ou demora na preparação.** Confira modelo, chave e cota ou créditos. Para voz de referência, confira os requisitos de amostra e transcrição do motor. Inicie serviços locais, aguarde que estejam prontos e tente novamente. Uma falha de configuração ou preparação mantém a chamada ativa que já funcionava.
- **O texto funciona, mas o microfone não.** Continue com `/voice say`. Confira a detecção do microfone no Discord, sua privacidade e o suporte ao idioma no modelo de STT. Endpoints STT compatíveis com OpenAI podem usar um idioma sugerido opcional, conforme o suporte do motor.
- **A persona demora a falar ou soa sem expressão.** Vozes com streaming compatível podem tocar enquanto a frase ainda é sintetizada. Outras terminam uma frase antes da reprodução. As indicações de fala disponíveis dependem do modelo e modo escolhidos.

Para um bot local, consulte [solução de problemas de voz no Docker](/self-hosting/docker-compose/#voice-troubleshooting). No bot hospedado com serviços próprios, registre endpoints acessíveis por HTTPS público. Consulte os [perfis de acesso remoto](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Conversão de texto para fala
<!-- anchor: text-to-speech -->

Peça a uma persona para enviar uma mensagem de voz ou use `/generate voice-message`. A permissão `Mensagens e Chat de Voz` fica em `/config` > `Plugins` > `Ferramentas Disponíveis`. Configure a voz em `/config` > `Persona` > `Voz`.

Personas sincronizadas com uma voz predefinida podem falar assim que você seleciona um modelo de TTS compatível. Se atribuir uma referência personalizada, você pode voltar à voz original selecionando a referência da predefinição da personagem na lista de vozes.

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

Se o servidor aceitar controle de humor, informe um humor como `calm` ou `excited` em `Direção de Entrega (Opcional)`.

O [Irodori v5 Small](/self-hosting/local-endpoints/text-to-speech/irodoritts/) oferece clonagem e design de voz em japonês. Use a configuração de marcação do Irodori v5 para manter as instruções de entonação fora das legendas.

### Motores locais de clonagem de voz (hospedagem própria)

Para clonagem e design de voz locais, consulte os [guias de texto para fala](/self-hosting/local-endpoints/text-to-speech/). Para motores que clonam a partir de uma referência, escolha **+ Adicionar Amostra** na lista de vozes em `/config` > `Persona` > `Voz` para enviar a amostra e atribuí-la à persona em uma só etapa. Você também pode gerenciar toda a biblioteca em `/config` > `Modelos` > `Parâmetros TTS e Vozes`.

## Fala para texto
<!-- anchor: speech-to-text -->

Um modelo de transcrição transforma anexos de áudio em texto que a TomoriBot pode usar na conversa. Escolha-o separadamente do TTS em `/config` > `Modelos` > `Trocar Modelos` selecionando um provedor e depois um modelo. Escolha `- Nenhum Modelo` para interromper a transcrição na chave do servidor. Google, Vertex AI, OpenRouter e ElevenLabs oferecem modelos de transcrição hospedados. Ao adicionar uma dessas chaves, o bot seleciona o modelo padrão do provedor se nenhum outro estiver transcrevendo. Registre qualquer modelo de transcrição do OpenRouter pelo ID em `/providers`. O ElevenLabs oferece `scribe_v3` (padrão) e o modelo anterior `scribe_v2`. Endpoints personalizados de transcrição estão disponíveis apenas no servidor.

Para Parakeet Shadow, registre a URL raiz do servidor em `/providers` com `parakeet-transcription`. Para servidores compatíveis com OpenAI, como WhisperX, você pode preencher `Idioma sugerido` ao registrar o modelo. Use um código de idioma de duas letras, como `ja` ou `en`, ou deixe em branco para detecção automática. Para opções locais, consulte os [guias de fala para texto](/self-hosting/local-endpoints/speech-to-text/).

Você também pode escolher um modelo de transcrição pessoal em `/personal config`. Suas próprias mensagens de voz usarão sua chave primeiro e recorrerão ao modelo do servidor se o fallback do servidor estiver ativado. A transcrição hospedada é cobrada pelo provedor para cada mensagem de voz que transcreve.

No chat de voz, ElevenLabs Scribe v3 e v2 e Google Gemini 3.5 Transcribe enviam áudio enquanto você fala. Endpoints personalizados compatíveis com OpenAI podem transmitir se suportarem transcrição manual em tempo real. Modelos hospedados ao vivo cobram a tarifa de tempo real de quem possui a chave pessoal ou do servidor usada. Vertex, OpenRouter e outros endpoints personalizados transcrevem cada segmento após uma pausa. Se o streaming falhar, a TomoriBot transcreve o segmento salvo pelo endpoint em lote.

As legendas de anexos de áudio e mensagens de voz ficam desativadas por padrão, mas a TomoriBot ainda usa transcrições bem-sucedidas na conversa. Ative `Transcrições de Fala` em `/config` > `Comportamento` > `Comportamento de Avisos` para publicá-las. Enquanto estiverem desativadas, a transcrição fica em cache por duas horas. Se a mensagem ainda estiver no histórico recente depois disso ou após reiniciar o bot, a transcrição poderá ser cobrada novamente.
