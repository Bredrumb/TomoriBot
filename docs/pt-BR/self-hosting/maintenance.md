---
title: "Manutenção & Backups"
sidebar:
  order: 5
aiGenerated: true
---

Gerencie sua instância do TomoriBot com hospedagem própria usando scripts de CLI que atualizam o código, fazem backup ou
restauram dados, rotacionam chaves de criptografia e verificam suas configurações. Execute-os no terminal do seu host ou no
ambiente Docker. Para exportações e exclusões de dados no Discord, consulte [Manipulação de dados](/features/knowledge/data-handling/).

O TomoriBot aplica migrações de banco de dados pendentes na inicialização. Algumas podem remover dados e não são revertidas
automaticamente, portanto faça backup antes de atualizar ou alternar entre branches.

## Scripts de manutenção

| Comando | Descrição |
|---|---|
| `bun run setup` | Abre o assistente de configuração para instalação base e módulos opcionais. |
| `bun run update` | Faz backup primeiro, depois puxa o código mais recente e instala dependências, artes de predefinições, clipes de voz e fontes. |
| `bun run backup` | Cria um pacote em `backups/` com o dump do seu banco de dados e os metadados de versão de criptografia necessários. Os segredos ficam separados. |
| `bun run restore-backup` | Restaura o banco de dados usando chaves de criptografia provisionadas separadamente (`--latest` ou `--from backups/<dir>`). |
| `bun run backup:personas` | Exporta apenas personas, com memórias do servidor, de todos os servidores. Reimporte-as com `/persona import`. Ele não pode restaurar um banco de dados. |
| `bun run nuke-db` | Remove todas as tabelas (inicie o bot depois para reinicializar). |
| `bun run purge-commands` | Limpa todos os comandos de barra registrados no Discord. |
| `bun run rotate-keys --bot-stopped` | Recriptografa todos os campos criptografados para a versão atual da chave. |
| `bun run env-doctor` | Verificação somente leitura da sua configuração: lista as entradas do `.env` que nada lê (apenas nomes, nunca valores) e onde cada variável é usada. |

| Comando | Precisa no host |
|---|---|
| `bun run backup`, `bun run update` | `pg_dump` no seu PATH |
| `bun run restore-backup` | `psql` no seu PATH |
| `bun run update --docker` | Bun, Git e Docker. O backup roda no contêiner, então não são necessárias ferramentas do PostgreSQL |

Para avatares locais, mantenha os webhooks gerenciados do TomoriBot. Excluí-los impede que o bot edite mensagens de
webhook mais antigas.

## Atualizando

Pare o bot em execução, registre o commit atual com `git rev-parse HEAD` e depois execute o atualizador com
backup prévio:

```sh
bun run update
```

- Ele faz backup do banco de dados, puxa o código e instala dependências e recursos. Faça backup de mídias e
  chaves de criptografia separadamente.
- Adicione `--build` se você executar a partir de `dist/`. Para o Compose, consulte
  [Docker Compose](/self-hosting/docker-compose/#maintenance-updating-and-backups).
- Teste branches em um banco de dados separado, porque alternar de volta não desfaz migrações.
- Se uma migração falhar, mantenha o bot parado, verifique os logs e siga as
  [etapas de restauração](#database-backups-and-recovery-keys) antes de retornar à versão anterior.

### Alterações de ambiente

- Execute `bun run env-doctor` para encontrar configurações não utilizadas no `.env`.
- Os tempos de recarga de comandos usam `COMMAND_COOLDOWN_SCALE` (padrão `1`; `0` desativa os tempos de recarga).
- Servidores locais de TTS não aceitam mais as antigas configurações de token de portador, e cada motor usa sua própria
  configuração de porta. Revise [Acesso à rede](/self-hosting/local-endpoints/text-to-speech/#network-access)
  antes de expô-los além da sua máquina.

## Backups

```sh
bun run backup
```

Os pacotes são armazenados em `backups/` ou `TOMORI_BACKUP_DIR`. Com o Docker Compose:

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run backup
docker compose start tomoribot
```

O Compose monta o diretório `backups/` do host no contêiner, então os pacotes ficam no host.

| Dados | No pacote do banco de dados | Como fazer backup |
|---|---|---|
| Banco de dados e versões de criptografia necessárias | Sim | `bun run backup` |
| `.env` e chaves de criptografia | Não | Guarde cada versão de chave em armazenamento protegido. Credenciais criptografadas com uma chave perdida não podem ser recuperadas |
| Mídia local em `data/` (avatares, amostras de voz, `data/custom-expressions/`) | Não | Copie o diretório e restaure-o nos mesmos caminhos |
| Expressões no GCS ou S3 | Não | Faça backup dos objetos de `custom-expressions/` e restaure-os no mesmo bucket |
| Expressões vinculadas | Não | Elas dependem de seus hosts externos |

Os pacotes contêm dados privados, portanto proteja-os. Pacotes mais antigos podem conter segredos em `config.env`.
A restauração não o carrega: revise-o em ambiente privado e forneça as chaves por meio da sua fonte normal de segredos.

### Backups automáticos

Fora da produção, a inicialização cria um backup quando a versão do bot muda ou o backup mais recente é mais
antigo que o intervalo. O Docker Compose faz isso dentro do contêiner do aplicativo.

| Variável | Padrão | Efeito |
|---|---|---|
| `TOMORI_AUTO_BACKUP_ENABLED` | `true` | `false` desativa os backups automáticos |
| `TOMORI_AUTO_BACKUP_INTERVAL_HOURS` | `24` | Idade mínima do backup mais recente antes de um novo |
| `TOMORI_AUTO_BACKUP_MAX` | `5` | Backups mantidos |

Os backups automáticos não incluem mídia nem chaves de criptografia.

## Backups de banco de dados e chaves de recuperação
<!-- anchor: database-backups-and-recovery-keys -->

Para restaurar um backup confiável:

1. Pare todas as instâncias do bot. Configure o banco de dados de destino, o token do Discord e as chaves de criptografia originais.
2. Instale o `psql` e as extensões de banco de dados necessárias, incluindo `pgvector`. A conta do banco de dados
   deve ter permissão para habilitar `pgcrypto`, ou um administrador deve habilitá-lo primeiro.
3. Execute `bun run restore-backup --latest` ou `bun run restore-backup --from "backups/<bundle-directory>"`.
   Verifique o destino e confirme as solicitações. A restauração verifica as chaves antes de qualquer comando SQL destrutivo.
4. Execute `bun run audit-keys` e `bun run rotate-keys --dry-run` antes de reiniciar. Se as credenciais precisarem
   de migração, execute `bun run rotate-keys --bot-stopped` e audite novamente.

Se a restauração falhar, mantenha o bot parado: instruções SQL anteriores já podem ter alterado o banco de dados.

Com o Docker Compose:

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run restore-backup --latest
docker compose up -d
```

## Rotacionando chaves de criptografia
<!-- anchor: rotating-encryption-keys -->

1. Faça backup do banco de dados e mantenha todas as chaves existentes em armazenamento protegido. Teste a recuperação em um
   banco de dados descartável antes de desativar qualquer chave.
2. Gere uma nova chave com `openssl rand -base64 32`. Adicione-a à fonte de segredos do bot como
   `CRYPTO_SECRET_V<version>` e selecione-a com `CRYPTO_SECRET_CURRENT`. Mantenha as versões mais antigas;
   `CRYPTO_SECRET` é a V1.
3. Pare todas as instâncias do bot e processos que gravam credenciais. Use a mesma fonte de segredos e configurações de
   banco de dados do bot; scripts de produção também precisam de `RUN_ENV=production`.
4. Execute `bun run audit-keys` e `bun run rotate-keys --dry-run`. Ambos devem ter êxito antes de prosseguir.
5. Execute `bun run rotate-keys --bot-stopped`, depois `bun run audit-keys`. Se algum deles falhar, mantenha o bot
   parado e todas as versões de chave disponíveis enquanto você corrige a falha.
6. Teste um banco de dados descartável restaurado com a chave atual retida. Teste backups mais antigos com suas chaves
   arquivadas antes de remover versões antigas da fonte de segredos ativa. Mantenha as chaves arquivadas enquanto seus
   backups existirem e, em seguida, reinicie o bot.

`--bot-stopped` registra sua confirmação; ela não pode detectar outra instância em execução nem limpar seu cache de
credenciais.

## Limpeza de chaves de API inativas
<!-- anchor: inactive-api-key-cleanup -->

Defina `API_KEY_INACTIVITY_DAYS` com um número inteiro positivo e reinicie o bot para excluir chaves de API armazenadas
que ficam sem uso. Deixe a variável indefinida para mantê-las.

```dotenv
API_KEY_INACTIVITY_DAYS=90
```

- **O que conta como uso:** qualquer requisição autenticada, incluindo respostas de falha do provedor. Chaves nunca
  utilizadas envelhecem a partir da inserção ou substituição. Chaves existentes receberam um período de carência completo
  quando o rastreamento foi instalado pela primeira vez.
- **Ativar mais tarde:** o rastreamento continua mesmo com a exclusão desativada, então ativar a configuração pode
  remover imediatamente chaves que já estejam inativas.
- **Quando é executada:** na inicialização e a cada hora, em lotes limitados no processo principal.
- **O que abrange:** chaves de API do servidor, pessoais, de rotação adicional e de serviços opcionais. As configurações
  de modelos salvas permanecem, e uma chave de rotação adicional elegível pode substituir uma chave primária expirada.
  Credenciais do host, como Vertex ADC, não são afetadas.
- **Restaurar o serviço:** insira a chave novamente em `/providers` ou `/personal providers`. Os modelos de fala podem
  precisar ser selecionados de novo.

A exclusão não revoga a chave no provedor nem a apaga de backups retidos. Revogue chaves comprometidas pelo console do
provedor e remova manualmente recursos do lado do provedor, como vozes criadas.

## Reinstalação limpa

`bun run nuke-db` remove todas as tabelas. Iniciar o bot depois reconstrói o esquema, os dados iniciais e as migrações do
zero. Nunca o execute sem um `bun run backup` recente, para que você ainda possa reverter.
