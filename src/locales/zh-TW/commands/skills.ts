export default {
  skills: {
    description: "管理這個伺服器已儲存的提示詞。需要「管理伺服器」權限。",
    add: {
      description: "為這個伺服器儲存新技能。",
      title: "新增技能",
    },
    edit: {
      description: "變更技能名稱、提示詞或我可以使用技能的時機。",
      skill_description: "選擇要編輯的技能。",
      title: "編輯技能",
    },
    remove: {
      description: "選擇要刪除的伺服器技能。",
      title: "移除技能",
      label: "要保留的技能",
      instructions: "請取消勾選要移除的技能。刪除前可以再確認一次。",
      confirm_title: "要刪除這些技能嗎？",
      confirm_description: "這個伺服器的所有成員都將無法再使用這些技能。你可以從先前儲存的設定匯出檔還原。\n\n{names}",
      confirm: "刪除技能",
      cancel: "取消",
      unchanged_title: "沒有變更",
      unchanged_description: "你保留了所有技能。",
      success_title: "技能已移除",
      success_description: "已從這個伺服器移除以下技能。若要還原，請匯入含有這些技能的設定匯出檔。\n\n{names}",
    },
    name: "技能名稱",
    name_placeholder: "翻譯員",
    purpose: "使用時機",
    purpose_description: "說明我何時可以自行選用這個技能。留空的話，使用這個技能就得執行/skill。",
    purpose_placeholder: "有人想把文字翻成英文時。",
    prompt: "要執行的提示詞",
    prompt_placeholder: "把{input}翻成英文，保留原文的語氣。",
    hint: "在提示詞中放入`{input}`，我就會把你在`/skill`輸入的文字填到那個位置。例如，輸入`bonjour`後，`把{input}翻成英文。`就會變成`把bonjour翻成英文。`\n\n如果你沒有輸入文字，`{input}`就會留空。如果提示詞中沒有`{input}`，我會把你輸入的文字加在提示詞後面。",
    server_only_title: "伺服器技能",
    server_only_description: "請在伺服器中使用這個指令。",
    empty_title: "目前還沒有技能",
    empty_description: "請伺服器管理員為這個伺服器新增技能。",
    stale_title: "技能清單已變更",
    stale_description: "請重新執行指令，從最新的清單中選擇技能。",
    invalid_title: "請檢查技能設定",
    invalid_description: "請輸入名稱和提示詞。名稱和使用時機各限一行。`skill:123`這類名稱已保留，不能使用。",
    limit_title: "技能數量已達上限",
    limit_description: "這個伺服器最多能儲存{limit}個技能。請先用`/skills remove`移除一個技能再新增。",
    duplicate_title: "名稱已被使用",
    duplicate_description: "請換個名稱，或用`/skills edit`更新這個技能。",
    saved_title: "技能已儲存",
    saved_description: "成員現在可以用`/skill`執行`{name}`。",
    starters: {
      catch_up: {
        name: "幫我跟上進度",
        prompt:
          "用幾個簡短的條列項目，讓剛加入的人跟上最近的對話。說明大家在聊什麼、做了哪些決定，還有哪些事沒定案。只根據你在這個頻道看得到的內容整理。",
      },
      explain: {
        name: "講給五歲小孩聽",
        prompt:
          "請解釋下方的主題。如果下方留空，就解釋大家現在聊的話題。假設對方完全沒接觸過這個主題，用日常用語說明，打一個生活中常見的比方，再舉一個具體的例子。\n\n{input}",
      },
      advocate: {
        name: "唱反調",
        prompt:
          "站在反方挑戰大家正在討論的主要論點。找出其中最站不住腳的假設，提出合情合理又最有力的反駁，再建議怎麼改進原本的想法。全程保持角色的口吻。",
      },
      settle: {
        name: "你來評評理",
        prompt:
          "公平考量這場爭論中雙方的說法。以角色的身分做出自己的判斷，並說明是哪個關鍵讓你做出決定。如果無法判斷，請說明還缺哪些資訊。",
      },
      hot_take: {
        name: "語出驚人",
        prompt:
          "針對下方的主題，提出一個出人意料又符合你個性的看法，並簡短說明理由。如果下方留空，就用大家現在聊的話題。\n\n{input}",
      },
      previously: {
        name: "前情提要…",
        prompt: "用電視劇開場旁白的口吻回顧最近發生的事。結尾要留下懸念，線索得來自實際發生過的事。",
      },
      twist: {
        name: "劇情反轉",
        prompt:
          "在目前的角色扮演場景中加入一個出人意料卻合情合理的發展。讓劇情和前文連貫，留給參與者自己決定如何反應。",
      },
      quest: {
        name: "支線任務",
        prompt:
          "從這段對話找靈感，設計一個簡短有趣的挑戰。替任務取個名字，訂一個大家可以一起挑戰的目標，再想一個虛構的獎勵。",
      },
    },
  },
};
