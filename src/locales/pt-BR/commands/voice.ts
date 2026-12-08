export default {
  voice: {
    description: `Entre em um canal de voz para conversar comigo (experimental).`,
    join: {
      description: `Inicie uma chamada no seu canal de voz ou mova a chamada ativa`,
      guild_only_title: `Só em servidores`,
      guild_only_description: `O chat de voz só funciona dentro de um servidor.`,
      not_in_voice_description: `Entre em um canal de voz e execute este comando novamente.`,
      failed_description: `Não consegui entrar no canal de voz. Confira se tenho as permissões Conectar e Falar nesse canal. Veja os logs do bot para mais detalhes.`,
      success_title: `Ouvindo`,
      success_description: `Estou ouvindo em {room}.`,
    },
    say: {
      description: `Digite o que quer dizer no chat de voz sem usar o microfone`,
      text_description: `O que você quer dizer no chat de voz ativo`,
      unavailable_title: `Entre no chat de voz ativo`,
      unavailable_description: `Você precisa estar no mesmo canal de voz que eu. Se precisar, use /voice join lá primeiro.`,
      empty_title: `Mensagem vazia`,
      empty_description: `Digite algo além de espaços.`,
      success_title: `Fala enviada`,
    },
    leave: {
      description: `Encerre a chamada ativa se estiver nela ou fizer parte da moderação`,
      success_title: `Conexão de voz encerrada`,
      success_description: `Saí do canal de voz.`,
      not_connected_title: `Sem conexão de voz`,
      not_connected_description: `Não estou conectada a nenhum canal de voz neste servidor.`,
    },
  },
};
