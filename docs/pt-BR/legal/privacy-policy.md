---
title: Política de Privacidade
description: Quais dados o TomoriBot oficial hospedado no Discord lê, compartilha e armazena e como você pode excluí-los.
---

*Aviso: Esta é uma tradução fornecida por conveniência. Em caso de conflito, a versão em inglês prevalece.*

Última atualização: 2026-12-10

Quando o TomoriBot responde em um canal do Discord, ele pode ler suas mensagens recentes mesmo que você nunca use comandos nem pague por uma assinatura. Quem administra um servidor deve informar os membros sobre o bot e esta política. Quem hospeda sua própria instalação tem controle sobre ela.

Para solicitações de privacidade, entre em contato com a pessoa responsável pelo bot pelo e-mail `privacy@tomoribot.app`.

## O que o bot lê e armazena

Para responder, o TomoriBot lê mensagens recentes, mídias relevantes, informações do servidor e do canal e dados de atividade disponíveis no Discord. O bot não armazena um histórico completo das conversas. Depois de uma resposta, os seguintes dados podem ficar armazenados.

- **Configurações e memórias.** Salvamos IDs do Discord, perfis, preferências, lembretes, memórias pessoais e do servidor, configurações de personas e arquivos que as pessoas adicionam, como documentos pesquisáveis, imagens, amostras de voz e transcrições. A memória de curto prazo, quando ativada, salva resumos. O bot ou outro membro pode salvar informações sensíveis sobre você em uma memória de longo prazo.
- **Personalização.** Armazenamos dados de busca derivados das memórias e registramos quando elas foram recuperadas. A exclusão de uma memória também remove esses dados. Memórias sem uso podem expirar para liberar espaço. As que os próprios membros adicionam ou editam ficam salvas até que sejam excluídas. Quando uma persona inicia uma conversa, registramos qual foi a persona, o canal, o membro mencionado, o objetivo da persona (que pode citar esse membro) e se alguém respondeu. Quando as menções de personas estão ativadas, as interações recentes ajudam a escolher qual membro a persona vai mencionar.
- **Uso e erros.** Armazenamos totais de uso e contamos as ações nas configurações por conta, servidor e dia. As contagens identificam o controle usado, sem registrar o valor inserido. Os registros de erro podem conter IDs, comandos, tempos de execução e parte de uma solicitação que falhou. Os registros podem incluir prompts, mensagens recentes e memórias. Para fazer referência a mídias geradas, o bot salva os prompts de imagem e vídeo e as transcrições de voz não publicadas com os IDs das mensagens correspondentes.
- **Contas e pagamentos.** Armazenamos as credenciais e os endereços de serviços que você fornece, as conexões entre canais e as credenciais de assinatura que gerenciamos. Criptografamos as credenciais armazenadas. Para conceder os benefícios do Patreon, vinculamos seu ID do Discord ao seu ID de membro do Patreon. Armazenamos seu nível de assinatura, a situação do pagamento, as datas, os patrocínios, a franquia, os gastos e detalhes das solicitações, como modelo, horário e custo. O Patreon cuida dos dados de pagamento. Após vincular as contas, descartamos seu token de acesso ao Patreon.

## Quem recebe seus dados e por quê

Os provedores que você ou seu servidor escolhem recebem as mensagens, os dados da persona, os arquivos ou as gravações de voz necessários para atender à solicitação. Um provedor de busca na web pode receber consultas e informações de contexto. O provedor que pesquisa memórias ou documentos salvos pode receber o texto deles e a mensagem mais recente, mesmo quando outro provedor gera a resposta. Antes que uma persona mencione alguém, o modelo do servidor pode receber o nome, a atividade e as memórias pessoais recentes desse membro, conforme as configurações de privacidade dele.

O Discord entrega as mensagens. Membros com permissão para exportar uma persona podem publicar sua amostra de voz e a transcrição como parte de um pacote público da persona. Uma sala do Matrix conectada compartilha mensagens com o canal do Discord ao qual está vinculada. O Patreon confirma a assinatura. O OpenRouter e seus provedores de modelos processam as solicitações pagas pela assinatura, e consultamos o OpenRouter para verificar os gastos. Os provedores de hospedagem e armazenamento guardam os dados necessários para operar o bot. Não vendemos dados pessoais.

O serviço funciona na Finlândia e mantém cópias de segurança para recuperação na Alemanha. A pessoa responsável pelo serviço o acessa das Filipinas. O Discord e os provedores de assinaturas e de IA podem processar dados nos Estados Unidos ou em outros países. Por e-mail, você pode perguntar quais garantias se aplicam a uma transferência e como obter uma cópia delas.

Usamos os dados para fornecer os recursos solicitados e os benefícios pagos, conforme nosso acordo com você. Nossos interesses legítimos são permitir conversas no servidor, proteger o serviço, evitar abusos e concessões duplicadas de franquia, corrigir falhas e identificar quais controles as pessoas têm dificuldade de usar. Você pode se opor a esse tratamento por e-mail. Ativar o bot na administração do servidor não equivale ao consentimento individual de cada membro.

## Por quanto tempo guardamos os dados

| Registros | Quando os removemos |
|---|---|
| Configurações, arquivos e memórias salvos e contagens vinculadas à conta | Quando os dados associados são apagados, conforme as regras sobre memórias descritas acima. Por padrão, os resumos de curto prazo expiram após 90 dias de inatividade. |
| Chaves de provedores e serviços opcionais fornecidas por você | Após 90 dias sem tentativa de solicitação autenticada. Respostas de erro contam como atividade. Para chaves nunca usadas, o prazo começa quando você as adiciona ou substitui. Para chaves já existentes, os 90 dias contam a partir do início do monitoramento. A remoção pelo bot não revoga a chave no provedor. |
| Registros de desempenho, IDs de mensagens do bot, prompts de mídias geradas e transcrições de voz | Em até 30 dias. Guardamos os registros de erro por 90 dias. |
| Conversas iniciadas por personas | Guardamos os registros de atividade por 30 dias e o objetivo da persona por até 90 dias. A entrada mais recente de cada canal fica salva até ser substituída, sem o membro mencionado nem o assunto. |
| Registros de acesso ao Patreon e atualizações de assinatura | Por padrão, os registros de acesso concluído ou expirado podem ser excluídos após uma hora. As atualizações expiram após 30 dias por padrão. |
| Assinaturas | Os vínculos, patrocínios, acessos e chaves gerenciadas são mantidos enquanto a assinatura estiver vinculada. Guardamos o uso detalhado por 90 dias ou até o fim do período pago atual, o que ocorrer por último. Após a desvinculação, guardamos um conjunto limitado de IDs de membros e totais por 90 dias, contados a partir do último destes eventos: a desvinculação, o fim do período pago ou a exclusão da chave gerenciada. Registros necessários para uma disputa específica ou obrigação legal podem ser guardados por mais tempo. |
| Cópias de segurança | As cópias de recuperação costumam ser substituídas em cerca de quatro semanas. Se houver uma falha na criação ou na verificação de uma cópia, as anteriores podem ficar armazenadas por mais tempo. As cópias incluídas em um snapshot do provedor de hospedagem podem permanecer até que o snapshot expire ou seja excluído. Removemos as cópias manuais de recuperação ou migração quando o trabalho termina. |

## Suas escolhas e seus direitos

- Use `/personal config` para definir a visibilidade das mensagens, o uso de memórias e as menções de personas. Consulte ou remova memórias com `/personal memories` ou `/memories`. Use `/personal export` para exportar configurações e memórias.
- `/personal nuke` apaga suas configurações pessoais, memórias, chaves, contagens de uso e lembretes criados por você ou para você. Suas opções de recusa por motivos de privacidade são mantidas. Se quiser, desative novamente as menções de personas. Memórias e documentos compartilhados são mantidos sem a autoria. **Se outra pessoa salvou informações sobre você, você pode nos pedir a remoção diretamente por e-mail**, mesmo que nunca tenha usado o bot.
- Quem administra o servidor pode executar `/nuke` antes de remover o bot. Se apenas remover o bot, os dados do servidor ficarão salvos para um futuro convite. Para acessar, desvincular ou apagar registros de assinatura, faça um pedido separado por e-mail. Com a desvinculação, encerramos o acesso e os patrocínios, removemos os registros locais de uso detalhado e solicitamos a exclusão da chave gerenciada. Para cancelar a cobrança, use o Patreon.
- Dependendo da legislação aplicável a você, inclusive no Espaço Econômico Europeu (EEE), no Reino Unido ou na Suíça, você pode solicitar acesso, correção, exclusão, restrição do tratamento ou uma cópia dos dados em formato portátil. Também pode se opor ao tratamento ou apresentar uma reclamação à autoridade local. Consulte o [diretório das autoridades do EEE](https://www.edpb.europa.eu/about-edpb/our-members_en), o [Information Commissioner's Office do Reino Unido](https://ico.org.uk/make-a-complaint/) ou a [Comissão Nacional de Privacidade das Filipinas](https://privacy.gov.ph/file-a-complaint/).

O serviço se destina a quem atende à idade mínima exigida pelo Discord em seu país (pelo menos 13 anos). Alguns recursos exigem uma idade maior. Se guardamos dados de alguém abaixo da idade mínima, avise por e-mail e os excluiremos. Anunciamos mudanças importantes no [servidor de suporte do Discord](https://discord.gg/bjCfHm9QsB) ou no repositório do projeto e atualizamos a data acima. Consulte os [Termos de Serviço](/legal/terms-of-service/).
