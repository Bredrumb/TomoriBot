---
title: "Gemini Live"
sidebar:
  order: 3
aiGenerated: true
---

Em uma chamada individual do Gemini Live, o Gemini ouve sua voz diretamente e responde em voz
alta como a persona que você escolher, sem modelos separados de transcrição e fala. Você precisa de uma
chave do Google com acesso ao Gemini Live 1.

## Inicie uma chamada Live
<!-- anchor: start-a-live-call -->

1. Ative o Google como seu provedor pessoal de texto para usar sua chave do Gemini. A chave do
   Google do servidor pode pagar pela chamada se o servidor e suas configurações pessoais permitirem.
2. Marque `Mensagens e Chat de Voz` e conceda ao bot as permissões da
   [configuração do servidor](/features/capabilities/voice-chat/setup/#set-up-the-server).
3. Entre em um canal de voz sem outras pessoas e execute `/voice join mode:Live`. Escolha um alter
   na lista `persona` ou deixe o campo em branco para falar com a persona principal. Espere o aviso
   de que o bot já está escutando antes de falar.

Escolha a voz da persona em `/config` > `Persona` > `Voz` > `Voz Live` ou deixe o campo em
branco para usar a voz padrão do Google. Você pode interromper uma resposta ou digitar com
`/voice say`. A chamada termina quando você executa `/voice leave`, sai do canal ou outra pessoa
entra nele.

Quando o servidor paga pela chamada, vale o tempo de recarga do chat do servidor. Se você falar
durante esse período, a chamada continua aberta, mas o Gemini não ouve essa fala. Veja no chat
do canal de voz quando você pode tentar de novo. Espere até esse momento e repita o que disse.
Se usar `/voice say`, só você vê o aviso.

## O que o Gemini sabe
<!-- anchor: what-gemini-knows -->

O Gemini segue os diálogos de exemplo da persona e tem acesso às memórias da persona sobre o
servidor e às suas memórias pessoais elegíveis. Tudo isso entra no custo de cada turno. Deixe seus
diálogos favoritos no topo da lista. Só os primeiros 8.000 caracteres cabem. Execute `/voice refresh`
para carregar alterações ou memórias salvas durante a chamada.

Com as ferramentas ativadas, o Gemini pode pesquisar na web, ler uma página, criar um lembrete,
ler ou publicar em um canal do Discord ou desligar a chamada. Depois que ele ler um canal
privado, execute `/voice refresh` antes de pedir que publique em outro lugar.

Quando você ativa `Transcrições de Fala`, o que você disse e a parte de cada resposta que ouviu
aparecem no chat do canal. A TomoriBot pode salvar memórias de longo prazo da chamada quando o
modelo de texto que ela usa para voz é pago da mesma forma que o Live, por exemplo, quando os
dois usam suas próprias chaves.
