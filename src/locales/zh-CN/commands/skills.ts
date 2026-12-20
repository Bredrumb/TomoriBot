export default {
  skills: {
    description: "管理这个服务器里已保存的提示词。需要「管理服务器」权限。",
    manage: {
      description: "查看、添加、编辑或移除这个服务器的技能。",
      title:
        "[服务器技能](https://docs.tomoribot.app/zh-CN/features/chatting-personality/chatting-and-triggers/#server-skills)",
      select: "选择一个技能来预览提示词，或添加新技能。",
      full: "选择一个技能来预览提示词。要添加新技能，请先移除一个技能。",
      empty: "添加一个技能，成员就能用`/skill`运行它。",
      add: "+ 添加技能",
      manual: "只能用`/skill`手动运行。",
      unchanged: "这个技能的设置没有变化。",
      stale: "技能列表已更改或表单已过期。请重新选择技能。",
      unavailable: "我没能加载这个服务器的技能。请重试。",
      retry: "重试",
    },
    add: {
      title: "添加技能",
    },
    edit: {
      title: "编辑技能",
    },
    remove: {
      title: "移除技能",
      confirm_title: "确定要移除`{name}`吗？",
      confirm_description:
        "移除后，这个服务器里的所有人都将无法使用这个技能。要恢复它，你需要一份包含这个技能的配置导出文件。",
      cancel: "取消",
      success_title: "技能已移除",
      success_description: "已移除`{name}`。如需恢复，请导入包含这个技能的配置文件。",
    },
    name: "技能名称",
    name_placeholder: "翻译助手",
    purpose: "使用时机",
    purpose_description: "说明我什么时候可以自行选择这个技能。留空则只能通过 /skill 使用。",
    purpose_placeholder: "有人请我把文字翻译成英语时。",
    prompt: "要执行的提示词",
    prompt_placeholder: "把 {input} 翻译成英语。保留原文的语气。",
    hint: "在提示词里写上`{input}`，我会把你在`/skill`里输入的文本放到这个位置。比如输入`bonjour`后，`把 {input} 翻译成英语。`就会变成`把 bonjour 翻译成英语。`\n\n如果你没输入文本，`{input}`就会留空。如果提示词里没有`{input}`，我会把你输入的文本加在提示词末尾。",
    server_only_title: "服务器技能",
    server_only_description: "请在服务器里使用这条指令。",
    empty_title: "还没有技能",
    empty_description: "请服务器管理员为这个服务器添加技能。",
    stale_title: "技能列表已更改",
    stale_description: "请重新运行指令，从最新的列表里选择。",
    invalid_title: "请检查技能设置",
    invalid_description: "请填写名称和提示词。名称和使用时机各限一行。`skill:123`这类名称是系统保留的。",
    limit_title: "技能数量已达上限",
    limit_description: "这个服务器最多可保存 {limit} 个技能。请先移除一个，再添加新技能。",
    duplicate_title: "名称已被占用",
    duplicate_description: "请换个名字，或编辑已有的同名技能。",
    saved_title: "技能已保存",
    saved_description: "成员现在可以用`/skill`运行`{name}`了。",
    starters: {
      catch_up: {
        name: "刚才聊到哪了",
        prompt:
          "分成几个简短的要点，帮刚来的人跟上最近的对话。说说大家主要在聊什么、做了哪些决定、还有什么没定下来。只根据你在这个频道里能看到的内容来总结。",
      },
      explain: {
        name: "当我只有五岁",
        prompt:
          "假设对方对这个话题一无所知，用日常用语解释下面的话题，打一个大家熟悉的比方，再举一个具体的例子。如果下面留空，就解释大家正在聊的话题。\n\n{input}",
      },
      advocate: {
        name: "唱个反调",
        prompt:
          "质疑大家正在讨论的主要观点。找出其中最站不住脚的假设，提出最有说服力且合乎情理的反驳，再建议怎么改进原来的想法。全程用你所扮演角色的口吻说话。",
      },
      fact_check: {
        name: "事实核查",
        prompt:
          "核查下面的说法；如果下面留空，就核查对话里最近一条涉及事实的说法。如果可以，先搜索网页。说明它是准确、有误导性还是错误的，用几句话解释原因，并说明你有多大把握。全程用你所扮演角色的口吻说话。\n\n{input}",
      },
    },
  },
};
