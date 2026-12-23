---
title: "Provedores & Modelos"
sidebar:
  order: 1
---

TomoriBot se conecta a provedores externos de IA em vez de hospedar um modelo integrado. Você pode conectar serviços hospedados como Google Gemini, OpenRouter e NovelAI ou apontá-los para endpoints auto-hospedados locais. Você precisa de pelo menos um provedor para começar a conversar.

## Assinatura

Em instâncias hospedadas do TomoriBot com a Assinatura habilitada, use `/subscribe` para vincular sua assinatura do Patreon e conferir sua cota restante. Um membro com permissão de Gerenciar Servidor pode escolher `Patrocinar este servidor` na visão geral ou `+ Patrocinar Servidor Atual` em `Servidores Patrocinados`. O comando `/providers` também oferece a opção de patrocínio.
Cada servidor tem um patrocinador ativo. A opção `Servidor já patrocinado` fica desabilitada até que esse patrocínio seja removido. Você pode patrocinar vários servidores; eles compartilham sua cota com seu uso pessoal.

## Chaves de API
<!-- anchor: api-keys -->

Adicione uma chave de provedor durante a configuração inicial com `/setup` ou posteriormente em `/providers` escolhendo `+ Add new Provider`. As chaves são criptografadas em repouso, para que ninguém, incluindo os administradores do servidor, possa lê-las.

`/setup` pergunta como as respostas devem chegar a um modelo antes de qualquer coisa, e a resposta decide o que coleta:

| Modo | O que coleta |
|---|---|
| Provedor de IA (recomendado) | Um provedor do catálogo mais sua chave API, validada e criptografada como rascunho. |
| Endpoint Personalizado | A conexão do endpoint e um modelo de texto, registrado dentro do assistente. Consulte [Endpoints personalizados](#custom-endpoints). |
| Usuário BYOK (somente guildas) | Nada: o servidor não mantém provedor próprio, portanto os membros devem fornecer provedores pessoais. |

Nada é gravado no banco de dados até que você pressione `Concluir Configuração`. Um assistente abandonado ou expirado deixa as linhas de provedor existentes do servidor intactas. Para substituir uma chave existente, use `/providers`, porque `/setup` não será executado em um servidor já configurado.

Substituir uma chave de provedor preserva suas configurações de amostragem salvas, incluindo o limite de tokens de saída.

Cada provedor tem suas próprias etapas de geração de chaves. Em `/help`, escolha `Configuração`, depois `Obter uma Chave de API` e escolha seu provedor para obter uma explicação passo a passo ou use estes pontos de partida:

| Provedor | Notas | Obtenha uma chave |
|---|---|---|
| Google Gêmeos | Nível gratuito, executa todos os recursos. Primeira configuração recomendada. | [Estúdio de IA](https://aistudio.google.com/apikey) |
| OpenRouter | Modelos pagos através de uma única chave. | [Chaves do OpenRouter](https://openrouter.ai/settings/keys) |
| NovelAI | Assinatura para narrativa, roleplay e geração de imagens. | [NovelAI](https://novelai.net/) |
| DeepSeek | Modelos de raciocínio pré-pagos. | [DeepSeek](https://platform.deepseek.com/api_keys) |
| NVIDIA NIM | Texto hospedado, incorporações e imagem. | [Compilação NVIDIA](https://build.nvidia.com/) |
| Antrópica | Modelos Claude através do API (não do Código Claude). | [Antrópico](https://console.anthropic.com/) |
| Z.ai | Família GLM. 🟡 Os ToS restringem o uso a cenários de codificação e agente. | [Z.ai](https://z.ai/) |
| Vertex AI | Nuvem Google via `gcloud` ADC (melhor para configurações executadas localmente ou de desenvolvimento). | Veja abaixo |
| Vertex AI Express | Google Nuvem API-chave BYOK (visualização, subconjunto Gemini). | [Modo Expresso](https://console.cloud.google.com/expressmode) |
| Personalizada | Qualquer endpoint compatível com OpenAI (Ollama, vLLM, LiteLLM,…). | consulte [Endpoints personalizados](#custom-endpoints) |

:::caution
Nunca compartilhe sua chave API com mais ninguém. Adicione ou substitua um token de autenticação do portador de um endpoint personalizado de sua ação `Editar Endpoint` em `/providers`.
:::

Um operador pode ativar a remoção automática de chaves de API não utilizadas. Se uma configuração salva perder sua chave, use **Editar** em `/providers` ou `/personal providers` para adicioná-la novamente. As configurações de modelo salvas permanecem. A remoção de uma chave armazenada não a revoga no provedor nem apaga cópias em backups.

Vertex AI autentica com Application Default Credentials (ADC) em vez de um segredo armazenado. Para hospedagem local, o ADC pode vir de `gcloud`; as implantações hospedadas devem usar uma identidade de carga de trabalho ou conta de serviço. Uma chave AI Studio API sozinha não autentica Vertex AI completo. O projeto Google Cloud selecionado deve ter faturamento e Vertex AI API ativados, e a identidade do host precisa de acesso Vertex. Quem hospeda o TomoriBot pode limitar o Vertex AI a certos servidores e usuários; os demais devem escolher um provedor diferente. O guia de configuração está disponível em Google Vertex AI na página `API Keys` em `/help`.

A configuração do Google Gemini e do Vertex AI valida as credenciais por meio do endpoint autenticado de listagem de modelos, e o Vertex AI Express valida chaves de API com `countTokens`, portanto a configuração nunca gera texto.

### Opcional: Chave do Brave Search

O Brave Search é separado do seu provedor de IA. Adicione a chave do Brave em `/providers` para que o TomoriBot possa pesquisar na web, ou consulte [Pesquisa na web](/features/capabilities/tools-and-extensions/web-search/) para ver outras formas de configurar a pesquisa. 🟡 O Brave inclui US$ 5/mês de crédito gratuito, portanto, defina um limite de uso de US$ 5 no painel do Brave para evitar cobranças inesperadas.

## Escolhendo Modelos

Use `/providers` para gerenciar credenciais do servidor, catálogos de modelos e registros de endpoints.
Use `/config` > `Modelos` > `Trocar Modelos` para definir os padrões do servidor. Ambos os comandos exigem
permissões de gerenciamento do servidor.

Membros individuais gerenciam suas próprias credenciais e catálogos com `/personal providers` e depois selecionam modelos pessoais em `/personal config`. As configurações pessoais os seguem em todos os servidores onde usam TomoriBot. Consulte [Personalização](/features/knowledge/personalization/#your-own-providers) para configuração do usuário.

Novas configurações do OpenRouter usam DeepSeek Flash Latest para chat e Gemini 3.1 Flash Lite para a alternativa de visão. Ambos usam créditos do OpenRouter. A substituição de uma chave preserva sua seleção de visão, incluindo `- No Model`.

Os painéis são intitulados `Provedores do Servidor` e `Provedores Pessoais`, portanto a propriedade fica clara na abertura.

A maioria dos recursos usa um modelo por vez. Para [geração de imagens](#choosing-image-models), você pode
dar à Tomori vários modelos para escolher.

- **Texto**: o modelo de chat principal.
- **Visão**: lê imagens quando o modelo de chat não consegue.
- **Incorporações**: alimenta a [base de conhecimento de documentos](/features/knowledge/memory/documents/).
- **Decisão**: um [modelo de Decisão](#decision-models) registrado. O [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) o utiliza para decidir quando entrar em uma conversa.
- **Vídeo**: geração de vídeo.
- **TTS (Design de Voz)**: fala usando uma descrição de voz salva.
- **TTS (Clone de Voz)**: fala usando uma amostra de referência ou voz do provedor.
- **Fala para Texto**: transcreve anexos de áudio com um modelo de transcrição hospedado ou um endpoint personalizado. Escolha um provedor e depois seu modelo; `- Nenhum Modelo` interrompe a transcrição na chave do servidor.

A lista de modelos marca o modelo padrão de cada provedor e exibe os preços em dólares americanos. Os modelos de Texto e de Decisão exibem o preço por milhão de tokens de entrada e de saída. Os modelos de imagem, vídeo e voz do OpenRouter mostram a unidade cobrada pelo OpenRouter: por imagem ou por milhão de tokens de imagem, por segundo de vídeo na resolução padrão do TomoriBot, e por milhão de caracteres ou por segundo de áudio. Modelos de imagem que você mesmo registrar não exibem preço. Um modelo sem preço listado não tem medição ou não está precificado no catálogo do TomoriBot, então consulte a página de preços do seu provedor antes de depender dele.

Os primeiros seis slots escolhem registros de catálogo de modelos. Os slots TTS e STT escolhem terminais com escopo de servidor, ativando o terminal selecionado em vez de gravar uma coluna de modelo. Registre e edite esses endpoints em `/providers`. `/personal config` mantém seis slots de roteamento de modelo pessoal e não inclui seletores de endpoint TTS/STT pessoais.

Você também pode gerenciar chaves de backup para failover automático e balanceamento de carga em `/providers`.

### Escolhendo modelos de imagem
<!-- anchor: choosing-image-models -->

Em `/config` ou `/personal config`, abra `Modelos` > `Trocar Modelos` > `Alterar modelos de imagem permitidos`.
Marque os modelos que a Tomori pode escolher para [imagens no chat](/features/capabilities/media-generation/image-generation/)
e geração automática. Se a lista ocupar várias páginas, salvar uma página não altera as outras.

As escolhas pessoais substituem as escolhas do servidor separadamente para a [NovelAI](/features/integrations/novelai/#image-generation)
e todos os outros modelos de imagem. Por exemplo, você pode usar sua própria chave da NovelAI e ainda usar os
modelos do Google do servidor. Servidores que exigem chaves pessoais oferecem apenas os seus próprios modelos.

Para registrar outro modelo, selecione o provedor ou endpoint dele em `/providers` ou `/personal providers`
e escolha `+ Adicionar Novo Modelo de Imagem`. Em `Finalidade ou descrição`, explique quando escolhê-lo em até
160 caracteres, como "Use para editar fotos mantendo os rostos intactos." O modelo de chat
recebe esse texto, portanto deixe de fora detalhes privados e chaves. Marque o novo modelo em `Trocar Modelos`
quando quiser que a Tomori o escolha por conta própria.

A opção `model` em `/generate image` e `/novelai generate image` permite usar um modelo registrado
compatível uma única vez, mesmo que esteja desmarcado. A geração manual prefere um padrão marcado e,
em seguida, o primeiro modelo marcado para aquele comando. Se nenhum estiver marcado, ela usa o padrão salvo.

## Modelos de Decisões
<!-- anchor: decision-models -->

Os modelos de decisões são uma categoria separada em `/providers` e `/personal providers`. Eles respondem a perguntas tipadas (sim ou não, ou uma escolha entre várias) com probabilidades. O registro não altera o modelo de chat ativo. Escolha o modelo de Decisão do servidor em `/config` > `Modelos` > `Trocar Modelos`. O [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) o utiliza como seu Verificador de Toques Ativos para saber quando uma conversa combina com os interesses de uma persona, a menos que um verificador diferente seja escolhido em `/config` > `Plugins` > `Natural Nudges`.

OpenRouter é o provedor nativo com suporte. Salve sua chave, abra o menu suspenso de modelos e escolha `+ Adicionar um modelo de decisões`. Insira um ID do catálogo de decisões verificado dele. O catálogo global mantém uma lista reduzida para diferentes necessidades: Decider Flash V1.2 (padrão, rápido e de baixo custo), Jev 1.14 (maior precisão), GPT-6 Luna Decisions (maiores entradas) e Mercury Decide Free (experimentação). Essas funções seguem as capacidades documentadas; a precisão e os limites exigem testes com suas próprias perguntas. A verificação semanal do catálogo oferece novas entradas para revisão. Registros adicionais pertencem ao seu servidor ou proprietário pessoal. A descoberta nativa fornece o limite de entrada documentado e os preços. Catálogos de chat não podem estabelecer suporte a decisões.

Para um serviço personalizado, escolha `Adicionar Novo Endpoint Personalizado` e, em seguida, `Compatível com System One` ou `Compatível com OpenAI Decisions` em `Compatibilidade de API`. Salve a URL base da API e a credencial Bearer opcional. O menu suspenso de modelos oferecerá `+ Adicionar um modelo de decisões` e herdará esse protocolo. Insira o ID do modelo documentado e o limite de tokens de entrada (no mínimo 512). Jev, Laya e Kev usam compatibilidade com System One. Endpoints existentes compatíveis com chat e nativos do Ollama não oferecem essa ação.

Origens simples são normalizadas para `/v1`. Versões explícitas e prefixos de gateway permanecem intactos: `https://decision.example.invalid/gateway/v1` chama `/gateway/v1/systemone` para System One ou `/gateway/v1/decisions` para OpenAI Decisions. A verificação de disponibilidade usa `GET <stored-base>/models` sem enviar dados de conversa; ela não certifica as capacidades do modelo. Modelos personalizados são registrados manualmente a partir da documentação do serviço quando a descoberta não consegue estabelecer os metadatos de capacidade necessários.

Abra um registro de decisão salvo para editá-lo. Edições personalizadas preservam a identidade exata do modelo e do endpoint. Escolha `Excluir este registro de decisão` em `Ação de registro` para removê-lo mantendo a conexão e as credenciais. A remoção do provedor ou endpoint pai remove os registros daquele proprietário. Outros proprietários retêm entradas compartilhadas. As listas de modelos paginam após 18 registros editáveis usando os controles de página existentes.

Registros e credenciais de provedores permanecem fora das exportações e importações de personas e configurações. A redefinição de configuração preserva registros salvos; a exclusão do pai os limpa explicitamente.

## Endpoints Personalizados
<!-- anchor: custom-endpoints -->

Endpoints personalizados permitem registrar serviços com hospedagem própria ou apoiados por proxy (Ollama, LM Studio, LiteLLM, vLLM, ComfyUI, TTS/STT local) como pacotes de provedores rotulados.

- **Escopo do servidor**: abra `/providers` para registrar e editar os endpoints do servidor.
- **Escopo pessoal**: abra `/personal providers` para catálogos de modelos pessoais (consulte [Personalização](/features/knowledge/personalization/#your-own-providers)). Endpoints personalizados de fala e transcrição estão disponíveis apenas no servidor.

Um rótulo é o nome do menu voltado para o usuário e agrupa recursos em um pacote quando eles compartilham um URL de terminal. Nunca é enviado para o serviço remoto. Os recursos atendidos por URLs diferentes precisam de rótulos distintos.

Dê ao endpoint um nome que você reconheça nos menus e relatórios de voz. Por exemplo, chame um servidor WhisperX de `whisperx`, escolha transcrição compatível com OpenAI e informe o modelo servido, como `large-v3-turbo`. Uma conexão pode agrupar modelos com a mesma URL. Endpoints personalizados de fala e transcrição estão disponíveis apenas no servidor.

Para adicionar um endpoint personalizado:

1. Em `/providers`, escolha `+ Adicionar Novo Endpoint Personalizado`.
2. Selecione a compatibilidade API e salve a conexão. Salvar prepara os recursos suportados por esse protocolo sem registrar nenhum modelo.
3. Selecione o novo endpoint e use seu menu suspenso de modelo para registrar um código e capacidade de modelo exatos. Adicionar um modelo ativa esse recurso.
4. Use o mesmo menu suspenso para anexar mais modelos ou editar registros existentes. Os modelos de texto declaram seus próprios recursos nesse formato, e os modelos de imagem declaram quais modos de solicitação eles suportam.

Para TTS e STT, registre o endpoint e seus modelos em `/providers` e, em seguida, escolha e ative o endpoint em `/config` > `Modelos` > `Trocar Modelos`. Esses slots de fala selecionam um endpoint em vez de uma entrada de catálogo de modelo.

A compatibilidade API determina os caminhos de solicitação e as cargas que o serviço implementa, portanto, também determina quais slots de capacidade a conexão prepara. O registro de modelos exatos para esses slots é uma etapa separada, porque o protocolo não pode ser inferido de forma confiável apenas a partir do URL do terminal.

O modo `Endpoint Personalizado` do `/setup` executa as mesmas duas etapas dentro do assistente: `Configurar Conexão` salva a compatibilidade, rótulo, URL e token de autenticação opcional do API atrás de uma verificação de acessibilidade, e `Configurar Modelo de Texto` registra o modelo de texto exato e suas declarações de capacidade. O botão do modelo permanece desativado até que a conexão seja validada e salvar novamente a conexão limpa a declaração do modelo porque as declarações dependem da compatibilidade do API. O assistente cria as linhas de conexão, provedor salvo, modelo e modelo ativo juntos quando você pressiona `Concluir Configuração`. O assistente registra apenas modelos de texto; Os recursos de imagem, vídeo, TTS e STT são registrados em `/providers`.

OpenCode Go (`https://opencode.ai/zen/go/v1`) e OpenCode Zen (`https://opencode.ai/zen/v1`) funcionam como endpoints personalizados compatíveis com OpenAI. TomoriBot envia a eles o ID de sessão por conversa necessário, derivado de um hash do canal e da persona, para que nenhum ID Discord saia do bot.

Para um modelo de texto compatível com OpenAI, escolha **Formato de Requisição de Texto** ao adicionar ou editar o modelo. **Chat Completions** (o padrão) envia solicitações para `/chat/completions`. **Responses API** usa `/responses`. Por exemplo, dois modelos podem compartilhar `https://gateway.example/v1` e uma mesma chave usando formatos diferentes. A lista de modelos por si só não consegue dizer quais rotas funcionam. Confira se o serviço suporta o formato selecionado e a combinação de ferramentas e raciocínio de que você precisa. A Tomori nunca troca de formato para tentar novamente uma solicitação.

**Compatibilidade de Chat Completion** permanece salva enquanto você usa Responses e volta a valer se você alternar de volta. Configure chamada de ferramentas, entrada de imagem e saída estruturada separadamente para cada formato.

Para instruções completas sobre a execução de servidores locais, consulte:

- [Configuração: LLM local](/self-hosting/local-endpoints/setup-local-llm/): Ollama, KoboldCPP, LM Studio, vLLM, LiteLLM.
- [Configuração: ComfyUI](/self-hosting/local-endpoints/setup-comfyui/): geração local de imagem e vídeo.
- [Configuração: ChatMock](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/): conta ChatGPT ou Codex CLI.

## Provedores Suportados
<!-- anchor: supported-providers -->

Se você não possui hardware para hospedar seus próprios modelos, o TomoriBot oferece suporte a uma ampla gama de serviços em nuvem. Nem todos os recursos estão disponíveis em todos os provedores.

### Provedores de LLM

| Provedor | Transmissão | Chamada de ferramenta | Entrada de imagem | Incorporações | Notas |
|---|---|---|---|---|---|
| Google Gêmeos | ✅ | ✅ | ✅ | ✅ | Modelos gratuitos disponíveis |
| OpenRouter | ✅ | ✅ | ✅ | ✅ | Usa créditos do OpenRouter |
| Antrópico (API) | ✅ | ✅ | ✅ | - | Não é o Código Claude |
| NovelAI | ✅ | - | - | - | Modelos de texto não podem usar ferramentas; consulte [NovelAI](/features/integrations/novelai/) |
| NVIDIA NIM | ✅ | ✅ | ✅ | ✅ | Modelos gratuitos disponíveis |
| DeepSeek | ✅ | ✅ | - | - | - |
| Z.ai | ✅ | ✅ | ✅ | - | Modelos gratuitos; 🟡 ToS = apenas codificação e uso do agente |
| Codificação Z.ai | ✅ | ✅ | - | - | Plano de assinatura |
| Google Vertex AI | ✅ | ✅ | ✅ | ✅ | Inclui versão Express 'gratuita' |
| CLI do Codex (via ChatMock) | ✅ | ✅ | ✅ | - | [Configuração](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/) |

### Geração de Imagem

| Provedor | Texto para imagem | Imagem a imagem | Pintura | Notas |
|---|---|---|---|---|
| Google | ✅ | ✅ | - | - |
| OpenRouter | ✅ | ✅ | - | - |
| NovelAI | ✅ | ✅ | ✅ | O suporte a referências e inpainting depende da [versão do modelo](/features/integrations/novelai/#image-generation). |
| NVIDIA | ✅ | - | - | Somente texto para imagem |
| Z.ai | ✅ | - | - | - |

Essas são as capacidades padrão. Em `Capacidades de Imagem`, marque apenas os modos que o modelo e sua API
suportam. Essas configurações determinam quais opções a Tomori pode usar com aquele modelo.

Para um modelo personalizado compatível com OpenAI que gera imagens por meio de `/chat/completions`, edite o modelo de imagem no respectivo endpoint em `/providers` ou `/personal providers`. Defina `Formato de Requisição de Imagem` como `Chat Completions`. O formato da Images API converte a proporção selecionada em dimensões em pixels, como `1024x1024` para imagens quadradas. O endpoint pode limitar os tamanhos aceitos.

Com `Imagem de referência` ativado, o formato da API de Imagens envia imagens de referência para `/images/edits` em JSON, como a OpenAI faz. Um servidor que aceita imagens de referência apenas como uploads de arquivo não pode usar imagens de referência com esse formato.

### Geração de Vídeo

| Provedor | Texto para vídeo | Imagem para vídeo | Notas |
|---|---|---|---|
| Google | ✅ | ✅ | Fluxo de trabalho de pesquisa assíncrona |
| OpenRouter | ✅ | ✅ | Fluxo de trabalho de pesquisa assíncrona |
| Z.ai | ✅ | ✅ | Fluxo de trabalho de pesquisa assíncrona |

### Voz & Áudio
<!-- anchor: voice-and-audio -->

| Provedor | Conversão de texto para fala | Fala para texto |
|---|---|---|
| ElevenLabs | Clone de voz (`eleven_v4`, `eleven_v4_turbo`, `eleven_v3`, `eleven_multilingual_v2`) | ✅ (`scribe_v3`, `scribe_v2`) |
| Google Gemini | Design de voz | ✅ |
| Vertex AI (padrão, global) | Design de voz | ✅ |
| OpenRouter Fish | Clone de voz | Não |
| OpenRouter Seed Audio, Qwen-Audio-3.1-TTS Next | Design de voz | Não |
| Modelos de transcrição do OpenRouter | Não | ✅ |

Por padrão, o OpenRouter usa o Fish S3 Pro para Clone de Voz e o Seed Audio 1.0 para Design de Voz.
Para adicionar outro modelo, abra o OpenRouter em `/providers` ou `/personal providers`, escolha
`+ Adicionar Novo Modelo de Fala` e digite o ID exato do modelo conforme aparece no catálogo de
fala do OpenRouter. Ao salvar, você seleciona o modelo para o modo escolhido.

- Escolha `Clone de Voz` para modelos que aceitam uma gravação de referência. Use `Tags em Colchetes`
  para indicações como `[laughs]` ou `Colchetes + Pares de Tags` se o modelo também aceitar
  `<whisper>só estas palavras</whisper>`. Use `Emoji` para indicações com emojis ou `Simples`
  para remover as indicações.
- Escolha `Design de Voz` para modelos que recebem a descrição da voz, as instruções de entonação
  e o roteiro em um único prompt. Um modelo que espera uma voz predefinida pode ler a descrição
  em voz alta. No Qwen Next e nos modelos que você adicionar, o limite de 1.100 caracteres vale
  para o prompt inteiro.

Os modelos integrados usam marcação própria e exigem o modo indicado na tabela.

#### ElevenLabs
<!-- anchor: elevenlabs -->

O ElevenLabs oferece vozes na nuvem e transcrição. Adicionar a chave em `/providers` seleciona
`eleven_v4` para Clone de Voz e `scribe_v3` para Fala para Texto quando nenhum outro modelo estiver transcrevendo.

| Modelo | Uso |
|---|---|
| `eleven_v4` | Padrão, interpreta instruções entre colchetes como `[whispers]` |
| `eleven_v4_turbo` | Mais rápido e com metade dos créditos por caractere |
| `eleven_v3` | Interpreta instruções entre colchetes |
| `eleven_multilingual_v2` | Vozes ajustadas antes do v3. Remove as instruções entre colchetes antes de falar |

| Para | Faça isto |
|---|---|
| Dar uma voz ElevenLabs a uma persona | Atribua a voz em `/config` > `Persona` > `Voz` |
| Clonar uma amostra de voz salva | Atribua a amostra da biblioteca de vozes e selecione ElevenLabs para Clone de Voz |
| Importar um clone instantâneo existente | Selecione um modelo de Clone de Voz do ElevenLabs e abra `/config` > `Modelos` > `Parâmetros TTS e Vozes` > `Importar do ElevenLabs` |
| Usar sua própria conta | Adicione uma chave em `/personal providers` e escolha os modelos em `/personal config` |
| Interromper solicitações na conta do servidor | Remova a chave em `/providers` |

Ao clonar uma amostra, a primeira solicitação cria uma voz na conta da chave usada. Isso exige
clonagem instantânea de voz (Instant Voice Cloning) e um espaço de voz livre. Personas que compartilham uma amostra reutilizam o clone,
e a pessoa proprietária da conta pode baixar o clipe no ElevenLabs. Uma importação exige um clone
que pertença à conta ElevenLabs do espaço de trabalho e une os clipes dele em uma única amostra da biblioteca,
que outros modelos de Clone de Voz também podem usar.

Uma voz de persona de outra conta usa a chave do servidor quando o fallback do servidor está ativado. Depois que você
troca para outro modelo de Clone de Voz, as personas mantêm a voz ElevenLabs se o novo modelo não
puder usar a amostra ou a descrição delas.

Os motores de voz locais são cobertos por [Hospedagem Própria](/self-hosting/). Para pesquisa na web integrada e leitura de URL, consulte [Ferramentas e extensões](/features/capabilities/tools-and-extensions/web-search/).
