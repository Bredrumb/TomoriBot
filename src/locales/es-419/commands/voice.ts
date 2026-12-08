export default {
  voice: {
    description: `Únete a un canal de voz y habla conmigo (experimental).`,
    join: {
      description: `Inicia una llamada en tu canal de voz o mueve la llamada activa`,
      guild_only_title: `Comando solo para servidores`,
      guild_only_description: `El chat de voz solo funciona dentro de un servidor.`,
      not_in_voice_description: `Únete primero a un canal de voz y vuelve a ejecutar el comando.`,
      failed_description: `No pude conectarme al canal de voz. Comprueba que tengo los permisos \`Conectar\` y \`Hablar\` en ese canal. Consulta los registros del bot para ver los detalles.`,
      success_title: `Estoy escuchando`,
      success_description: `Estoy escuchando en {room}.`,
    },
    say: {
      description: `Participa en el chat de voz por escrito, sin usar el micrófono`,
      text_description: `Lo que quieres decir en el chat de voz activo`,
      unavailable_title: `Únete al chat de voz activo`,
      unavailable_description: `Debes estar en el canal de voz donde estoy. Si hace falta, usa /voice join primero.`,
      empty_title: `Mensaje vacío`,
      empty_description: `Escribe algo más que espacios.`,
      success_title: `Turno enviado`,
    },
    leave: {
      description: `Termina la llamada activa como participante o moderador`,
      success_title: `Conexión de voz cerrada`,
      success_description: `Salí del canal de voz.`,
      not_connected_title: `Sin conexión de voz`,
      not_connected_description: `No estoy en ningún canal de voz de este servidor.`,
    },
  },
};
