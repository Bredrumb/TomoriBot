---
title: "Busca no Danbooru"
sidebar:
  order: 6
---

A busca de tags no Danbooru ajuda o TomoriBot a descobrir a aparência de um personagem antes de gerar uma imagem. Ela também pode encontrar tags de trajes e cosplay quando você pede para vestir outro personagem como ele. Modelos de imagem de anime como o NovelAI usam essas tags para descrever o personagem e suas roupas.

Com `Busca no Danbooru` ativada (`/config` > `Plugins` > `Ferramentas Disponíveis`, ativada por padrão), ela pode buscar tags antes de usar sua ferramenta de geração de imagem:

- Nomes, apelidos e erros de digitação são resolvidos para a tag real (`ryza` se torna `reisalin stout`), com a contagem de postagens que a utilizam. Uma correspondência corrigida ou parcial pode representar algo diferente, então ela verifica isso.
- Para um personagem ou um de seus trajes, ela também obtém as tags que mais frequentemente aparecem com ele, os trajes nomeados do personagem, a tag de cosplay e um breve resumo de wiki. Essas tags são extraídas apenas de postagens livres e sensíveis, em todos os canais.

Por padrão, **Mínimo** mostra apenas o título **Busca de tags no Danbooru**. A TomoriBot salva a lista de tags por 30 dias para poder reutilizá-la enquanto o aviso ainda estiver no histórico da conversa. Escolha **Detalhado** para ver as tags e copiá-las para um prompt de `/generate image`.

Você pode alterar o detalhamento ou ocultar **Buscas de Tags no Danbooru** em `/config` > Comportamento > Comportamento de Avisos. As buscas ocultas e as buscas que a persona inicia por conta própria, como durante um Natural Nudge ou um lembrete, vão apenas para o registro de pensamentos quando disponível. Ela pode precisar buscar essas tags novamente em uma resposta posterior.

### Busca de Arte e Leitura de Postagens
<!-- anchor: art-search-and-post-reading -->

A mesma opção permite que ela compartilhe arte existente e leia as tags de uma postagem:

- Ao pedir para ela mostrar arte de algo, ela envia até 4 imagens aleatórias bem avaliadas do Danbooru em uma única mensagem, com link para cada postagem. Imagens questionáveis e explícitas recebem aviso de spoiler. O Danbooru permite apenas 2 tags por busca, portanto ela escolhe as mais específicas, geralmente o personagem ou a série.
- Ao receber o ID de uma postagem do Danbooru ou um link `danbooru.donmai.us/posts/`, ela lê suas tags agrupadas em personagem, série, artista, meta e geral.

Sob o Modo de Ferramenta Deliberada, um link de postagem na mensagem oferece a ela o leitor de postagens, e pedir para ver arte "de" algo (ou citar o Danbooru) oferece a busca de arte e a busca de tags. Um pedido de geração de imagem também oferece a busca de tags, para que ela possa verificar as tags de um personagem primeiro.

Qualquer pessoa também pode executar `/booru search` para obter a mesma galeria sem precisar pedir a ela. O comando sugere tags conforme você digita e converte apelidos ou erros de digitação na tag real, e o rodapé exibe o que foi buscado. O parâmetro opcional `count` define quantas imagens enviar, de 1 a 10 (padrão: 4). Se houver menos postagens correspondentes, ele envia os resultados disponíveis.
A opção controla as ferramentas dela. Para limitar quem pode executar `/booru search`, use `Configurações do Servidor` > `Integrações` no Discord.

As classificações seguem o canal. Postagens livres e sensíveis funcionam em qualquer lugar; postagens questionáveis e explícitas apenas em canais com restrição de idade. Um tópico segue seu canal principal, e mensagens diretas contam como sem restrição de idade. Uma postagem com classificação acima de livre que tenha as tags `loli`, `shota` ou `toddlercon` nunca é enviada ou lida, em nenhum canal.
