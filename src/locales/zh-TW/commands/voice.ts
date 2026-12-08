export default {
  voice: {
    description: `加入語音頻道，跟我用語音聊天（實驗功能）`,
    join: {
      description: `在你所在的語音頻道開始通話，或將目前的通話移到另一個頻道`,
      guild_only_title: `僅限伺服器使用`,
      guild_only_description: `請在伺服器內使用語音聊天。`,
      not_in_voice_description: `請先加入語音頻道，再執行一次這個指令。`,
      failed_description: `我無法連上語音頻道。請確認我有權限連線到該頻道並發言。詳細資訊請查看機器人紀錄。`,
      success_title: `我正在聽`,
      success_description: `我正在 {room} 聆聽。`,
    },
    say: {
      description: `在語音聊天中用文字發言`,
      text_description: `你想在目前的語音聊天中說的話`,
      unavailable_title: `請加入目前的語音聊天`,
      unavailable_description: `你必須和我在同一個語音頻道。需要我加入時，請先使用\`/voice join\`。`,
      empty_title: `訊息空白`,
      empty_description: `請輸入至少一個非空白字元。`,
      success_title: `已送出語音聊天發言`,
    },
    leave: {
      description: `通話參與者或管理員可結束目前的通話`,
      success_title: `語音連線已關閉`,
      success_description: `我已離開語音頻道。`,
      not_connected_title: `尚未連線`,
      not_connected_description: `我目前沒有連到這個伺服器的語音頻道。`,
    },
  },
};
