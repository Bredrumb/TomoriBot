---
title: "Solução de problemas do chat de voz"
sidebar:
  label: "Solução de problemas"
  order: 4
aiGenerated: true
---

Resolva problemas com chamadas que não iniciam, personas que não respondem ou respostas que demoram
para chegar.

## Reinicie a conversa
<!-- anchor: reset-the-conversation -->

Se a persona começar a se repetir ou der respostas estranhas, execute `/voice refresh` durante a
chamada. Ela esquece o que aconteceu até ali, incluindo a saudação e a memória de curto prazo do
canal de voz, e espera você falar ou digitar. O comando publica uma confirmação. A lista de
bloqueio do servidor impede o uso de `/voice refresh` e `/voice leave`, até para quem modera.

## Resolva problemas que impedem a chamada ou a resposta
<!-- anchor: fix-a-call-that-will-not-start-or-answer -->

- **`/voice join` lista configurações que faltam.** Siga o aviso privado. Veja se há espaço no
  canal e confirme que nem você nem o bot estão com o microfone silenciado pelo servidor.
- **O Acesso aos Gatilhos bloqueia a chamada.** Peça a quem gerencia o servidor que abra
  `/config` > `Comportamento` >
  [Acesso aos Gatilhos](/features/setup-administration/server-moderation/#trigger-access). Se o
  servidor restringe os canais, inclua o canal de voz na lista mesmo quando você usa `/voice join`
  em um canal de texto permitido. Se a persona escolhida tiver uma lista própria em `Personas`,
  adicione o canal de voz ali também. Se o servidor restringe os cargos, você precisa ter um dos
  cargos permitidos. Esses limites valem mesmo com Sempre Responder ativado.
- **Só a sua conta está bloqueada.** Peça a quem gerencia o servidor que abra `/moderation` >
  `Lista Negra de Usuários` e verifique se sua conta está na lista de bloqueio do servidor ou se
  a persona que você quer chamar silenciou ou bloqueou você.
- **A privacidade bloqueia a chamada.** Todo mundo na chamada precisa escolher `Parcial` ou
  `Nenhum` em `/personal config` > `Privacidade`. Quem quiser manter a privacidade em
  `Completo` pode sair do canal de voz antes do início da chamada.
- **Um modelo falha na preparação.** Confira o modelo selecionado, a chave dele e quanto ainda
  resta de cota ou crédito. Se a voz usa uma referência, confira os requisitos do motor para
  a amostra e a transcrição. Inicie os motores locais e espere que fiquem prontos. Se a
  preparação falhar, uma chamada já em andamento continua.
- **Digitar funciona, mas o microfone não.** Use `/voice say` enquanto resolve o problema.
  Confira se o Discord detecta seu microfone, se sua configuração de privacidade permite que
  a TomoriBot ouça você e se o modelo de fala para texto aceita seu idioma.

Se você hospeda o bot no Docker, consulte a [solução de problemas de voz no Docker](/self-hosting/docker-compose/#voice-troubleshooting).

## As respostas demoram demais
<!-- anchor: replies-are-too-slow -->

O modelo de resposta costuma demorar mais. Comece por ele. Um [relatório de latência](#latency-report)
mostra qual etapa está demorando.

- **Escolha um modelo de resposta rápido.** Modelos pequenos e rápidos, como DeepSeek Flash no
  DeepSeek ou Claude Haiku na Anthropic, respondem antes que os maiores. Respostas faladas já pulam
  a etapa de raciocínio.
- **Execute o modelo de resposta no seu computador.** Um
  [modelo local](/self-hosting/local-endpoints/setup-local-llm/) em uma GPU potente evita a
  espera por um serviço hospedado.
- **Escolha uma voz com streaming.** Uma voz que
  [transmite áudio durante chamadas](/features/capabilities/voice-chat/setup/#local-text-to-speech)
  começa a falar enquanto ainda gera a frase. Com as outras vozes, cada frase precisa ficar
  pronta antes de tocar.
- **Transcreva enquanto você fala.** Um
  [motor de fala para texto](/features/capabilities/voice-chat/setup/#local-speech-to-text) que
  transcreve enquanto você fala elimina a espera pela transcrição depois que você para.

## Relatório de latência
<!-- anchor: latency-report -->

Conceda ao bot a permissão `Anexar arquivos` no canal de voz e inicie com
`/voice join diagnostics:true`. Quando a chamada termina ou muda de canal, ela publica
`voice-latency.md` no chat daquele canal. O relatório mede cada etapa entre o fim da sua fala
e o primeiro áudio da resposta e lista os modelos usados. Ele omite o que foi dito e quem falou.

O relatório não consegue medir quando a primeira palavra da resposta chega aos alto-falantes.
Para medir isso, use um cliente do Discord que esteja na chamada.
