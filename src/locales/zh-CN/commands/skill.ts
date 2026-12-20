export default {
  skill: {
    description: "对最近的对话运行服务器里已保存的技能。",
    skill_description: "选择这个服务器里已保存的技能，或输入技能的完整名称。",
    choice_separator: "：",
    persona_description: "选择一个人格，留空则自动选择。",
    input_description: "输入要交给技能处理的文本，或为这次回复补充说明。",
    input_required_title: "这个技能需要输入文本",
    input_required_description: "请重新运行`/skill`，并在`input`字段里输入文本。",
    prompt_too_long_title: "技能提示词过长",
    prompt_too_long_description:
      "请缩短输入的文本。已保存的提示词会多次插入你的文本，插入后总长度超过了 4,000 个字符。",
    success_title: "技能已启动",
    success_description: "正在对最近的对话运行 **{skill}**。",
    no_messages_description: "使用`/skill`之前，请先在这个频道里发一条消息。",
    cooldown_active: "请等 **{seconds}** 秒再使用`/skill`。这条指令与消息触发共用冷却时间。",
    channel_not_whitelisted: "你只能在服务器向你的身份组开放的频道里使用`/skill`。",
    persona_access_blocked: "按你当前的白名单权限和个人聚焦设置，这个频道里没有可用于`/skill`的人格。",
    persona_blocked_description: "{bot} 屏蔽了你，所以现在没法用`/skill`让 {bot} 回复。屏蔽会在 {time} 解除。",
  },
};
