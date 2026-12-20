export default {
  skills: {
    description: "管理這個伺服器已儲存的提示詞。需要「管理伺服器」權限。",
    manage: {
      description: "查看、新增、編輯或移除這個伺服器的技能。",
      title:
        "[伺服器技能](https://docs.tomoribot.app/zh-TW/features/chatting-personality/chatting-and-triggers/#server-skills)",
      select: "選擇技能來預覽提示詞，或新增技能。",
      full: "選擇技能來預覽提示詞。技能數量已達上限，請先移除一個技能再新增。",
      empty: "新增技能後，成員就能用`/skill`執行。",
      add: "+ 新增技能",
      manual: "只能用`/skill`手動執行。",
      unchanged: "這個技能的設定和原本一樣。",
      stale: "技能清單已變更，或表單已過期。請重新選擇技能。",
      unavailable: "我無法載入這個伺服器的技能，請再試一次。",
      retry: "重試",
    },
    add: {
      title: "新增技能",
    },
    edit: {
      title: "編輯技能",
    },
    remove: {
      title: "移除技能",
      confirm_title: "要移除`{name}`嗎？",
      confirm_description: "移除後，這個伺服器的所有成員都將無法再使用這個技能。你可以從含有這個技能的設定匯出檔還原。",
      cancel: "取消",
      success_title: "技能已移除",
      success_description: "已移除`{name}`。若要還原，請匯入含有這個技能的設定匯出檔。",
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
    limit_description: "這個伺服器最多能儲存{limit}個技能。請先移除一個技能再新增。",
    duplicate_title: "名稱已被使用",
    duplicate_description: "請換個名稱，或編輯現有的技能。",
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
      fact_check: {
        name: "事實查核",
        prompt:
          "請查證下方的說法。如果下方留空，就查證對話中最近一項關於事實的說法。可以的話，先上網搜尋。說明這項說法是正確、具誤導性還是錯誤，用幾句話解釋原因，並說明你的把握程度。全程保持角色的口吻。\n\n{input}",
      },
    },
  },
};
