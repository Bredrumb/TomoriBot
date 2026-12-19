export default {
  skill: {
    description: "對最近的對話執行這個伺服器已儲存的技能。",
    skill_description: "選擇這個伺服器已儲存的技能，或輸入技能的完整名稱。",
    persona_description: "選擇一個人格，或留空讓我自動選擇。",
    input_description: "提供要讓技能處理的文字，或為這次回覆補充指示。",
    input_required_title: "這個技能需要輸入內容",
    input_required_description: "請重新執行`/skill`，並在`input`欄位輸入文字。",
    prompt_too_long_title: "技能提示詞過長",
    prompt_too_long_description: "儲存的提示詞多次用到你輸入的內容，組合後超過4,000個字元。請縮短輸入內容再試一次。",
    success_title: "技能已開始執行",
    success_description: "正在對最近的對話執行你選擇的技能。",
    no_messages_description: "請先在這個頻道傳一則訊息，再執行`/skill`。",
    cooldown_active: "請再等**{seconds}**秒才能使用`/skill`。這個指令與訊息觸發共用冷卻時間。",
    channel_not_whitelisted: "你只能在伺服器開放給你所屬身分組的頻道使用`/skill`。",
    persona_access_blocked: "依你目前的白名單權限與個人聚光燈設定，這個頻道沒有可用於`/skill`的人格。",
    persona_blocked_description: "{bot}已封鎖你，所以現在無法用`/skill`讓{bot}回覆。封鎖會在{time}解除。",
  },
};
