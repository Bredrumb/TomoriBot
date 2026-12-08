export default {
  voice: {
    description: `让我加入语音频道，和你语音聊天（实验功能）。`,
    join: {
      description: `在你所在的语音频道开始通话，或移动当前通话`,
      guild_only_title: `仅限服务器`,
      guild_only_description: `语音聊天只能在服务器里使用。`,
      not_in_voice_description: `先加入一个语音频道，再试一次。`,
      failed_description: `我连不上语音频道。请确认我有权限连接该频道并发言，详情见机器人日志。`,
      success_title: `可以开始说话了`,
      success_description: `我正在 {room} 聆听。`,
    },
    say: {
      description: `在语音聊天中用文字发言，无需麦克风`,
      text_description: `你想在当前语音聊天中说的话`,
      unavailable_title: `请加入当前语音聊天`,
      unavailable_description: `你需要和我在同一个语音频道。如果我还没加入，先用\`/voice join\`。`,
      empty_title: `消息为空`,
      empty_description: `请输入空格以外的内容。`,
      success_title: `发言已提交`,
    },
    leave: {
      description: `通话参与者和管理员可结束当前通话`,
      success_title: `已断开语音连接`,
      success_description: `我已离开语音频道。`,
      not_connected_title: `未连接语音频道`,
      not_connected_description: `我没有连接这个服务器里的语音频道。`,
    },
  },
};
