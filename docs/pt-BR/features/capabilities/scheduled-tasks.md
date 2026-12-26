---
title: "Tarefas Agendadas"
sidebar:
  order: 2
---

Defina lembretes para você mesmo ou agende anúncios recorrentes sem sair do chat. Pergunte diretamente ao bot e ela criará a programação para você. As tarefas agendadas pertencem à persona ativa.

Os lembretes notificam o usuário alvo quando eles são acionados, enquanto as autotarefas são ações que a persona realiza por conta própria no horário agendado.

## Criando uma Tarefa

Diga a ela o que agendar no chat:

```text
remind me to submit the report at 14:30
every Friday at 8pm, post a reminder that game night is starting
on the 31st of every month, remind me to pay rent
```

Ela analisa o tempo solicitado e a recorrência. Os lembretes enviam ping ao usuário alvo quando eles são acionados. As tarefas são ações silenciosas que a persona realiza quando chega a hora.

Um agendamento pode se repetir por minuto, hora ou mês. Peça uma quantidade de entregas ou um horário limite para encerrá-lo automaticamente. Se você disser "lembre-me a cada hora" sem informar um horário de início, o primeiro lembrete fica para daqui a uma hora. Agendamentos por minuto e por hora também podem usar uma janela diária no fuso horário do servidor, como de 09:00 a 17:00. Um acionamento fora da janela passa para a próxima abertura. Um agendamento mensal mantém o mesmo dia e horário. Em um mês que não tenha esse dia, ele será executado no último dia do mês (30 de abril para o dia 31) e voltará ao dia 31 no mês seguinte.

## Fusos Horários

Horários absolutos (como "às 14h30" ou "na sexta-feira às 20h") usam o fuso horário do servidor (`/config` > `Comportamento` > `Comportamento Geral`) por padrão. Se você definir seu próprio fuso horário com `/personal config`, o bot converterá sua hora local automaticamente. "lembre-me às 9h" significa 9h, mesmo que o servidor esteja em outro fuso horário. Os tempos relativos (como "em 2 horas") não dependem de fusos horários e são sempre seguros.

Quando um lembrete é direcionado a um usuário cujo fuso horário pessoal é diferente do do servidor, a confirmação mostra os dois relógios: o horário do servidor e o horário local do destino. Se um horário estiver rotulado incorretamente, corrija-o com uma mensagem de acompanhamento ou `/scheduled-task edit`.

## Gerenciando Tarefas

Dois comandos de barra permitem revisar e ajustar programações existentes:

- `/scheduled-task edit`: altera o conteúdo de uma tarefa, o próximo horário de acionamento, o intervalo de repetição (em minutos, horas ou meses), o limite de repetição ou o alvo do lembrete. Insira um intervalo como `15m`, `2h` ou `1mo`. Defina como `0` para uma tarefa única. Limpe o campo de limite para repetir indefinidamente.
- `/scheduled-task remove`: exclua um lembrete ou tarefa.

Ambos os comandos abrem um seletor listando suas programações existentes por persona, horário, canal e recorrência.

:::tip
Membros com `Gerenciar Servidor` veem todos os agendamentos do servidor, com as entradas de outros membros mostrando quem as criou. Todos os outros veem apenas os seus próprios.

Pedir à TomoriBot no chat para excluir um agendamento segue a mesma regra: você pode excluir aqueles que criou ou que lembram você, e membros com `Gerenciar Servidor` podem excluir qualquer um.
:::

Um servidor pode conter até 100 lembretes e tarefas pendentes por vez. Quando estiver cheio, a TomoriBot avisará você em vez de adicionar outro; remova os antigos com `/scheduled-task remove` para liberar espaço.

Gerentes do servidor podem desativar `Tarefas Agendadas` em `/config` > `Plugins` > `Ferramentas Disponíveis`.
Ela então não pode criar, alterar ou excluir agendamentos no chat. Os agendamentos existentes continuam sendo
executados, e `/scheduled-task edit` e `/scheduled-task remove` continuam funcionando.

Cada vez que um agendamento criado por você é executado no modelo de IA do servidor, ele consome uma das suas respostas de texto da [cota](/features/setup-administration/server-moderation/#cost-control-quotas) do servidor. Se sua cota acabar ou a persona do agendamento estiver na cadeia, o lembrete ainda chega como uma mensagem simples, sem IA. No caso de uma tarefa, o bot pula a execução e menciona você em um aviso. A próxima ocorrência mantém o horário habitual.

Se um moderador colocar você na lista negra, seus agendamentos serão pausados silenciosamente: os recorrentes pulam suas execuções e são retomados se a lista negra for removida, e os únicos que vencerem durante esse período são descartados.

## Lembretes em chamadas de voz

Durante uma chamada, peça para ela lembrar você de estudar em 20 minutos ou contar uma piada para todos em 10 minutos. Ela cria um lembrete ou tarefa única no canal de voz. Horários usam o fuso do servidor. Use `/scheduled-task edit` ou `/scheduled-task remove` para alterá-los.

Ela fala o lembrete se a mesma chamada ainda estiver ativa e você estiver nela e puder ouvir. Se você sair, ensurdecer ou encerrar a chamada antes do horário, o lembrete chega com uma menção no chat do canal de voz. Uma tarefa da própria persona é executada em voz alta se alguém puder ouvir.

Sem resposta a um lembrete falado, ela verifica novamente após 10 segundos e depois de mais 30 segundos. As verificações seguintes ocorrem após 1, 3, 5, 10, 20 e 40 minutos. Fale ou use `/voice say` para interrompê-las. Se você sair ou a chamada terminar enquanto ela aguarda, ela envia o lembrete mais uma vez no chat original, como lembrete simples com menção.

## Como Funciona a Entrega

Os lembretes só são marcados como concluídos após a entrega ser bem-sucedida. Se a entrega for interrompida, TomoriBot tenta novamente automaticamente sem alterar a programação recorrente.

Se a entrega falhar repetidamente e atingir o limite de novas tentativas, TomoriBot publicará um aviso com o conteúdo agendado e o ID da tarefa. Lembretes de usuário com falha enviam ping ao alvo para que o lembrete não seja perdido, enquanto tarefas automáticas com falha não enviam ping. As programações únicas são então removidas, enquanto as programações recorrentes permanecem ativas para a próxima ocorrência e podem ser gerenciadas com `/scheduled-task edit` ou `/scheduled-task remove`.

---

Para obter mais recursos, consulte [Ferramentas e extensões](/features/capabilities/tools-and-extensions/built-in-tools/).
