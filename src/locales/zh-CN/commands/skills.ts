export default {
  skills: {
    description: "管理这个服务器里已保存的提示词。需要「管理服务器」权限。",
    add: {
      description: "为这个服务器保存一个新技能。",
      title: "添加技能",
    },
    edit: {
      description: "更改技能名称、提示词或我可以使用这个技能的时机。",
      skill_description: "选择要编辑的技能。",
      title: "编辑技能",
    },
    remove: {
      description: "选择要删除的服务器技能。",
      title: "移除技能",
      label: "要保留的技能",
      instructions: "取消勾选要移除的技能。删除前可以再核对一次。",
      confirm_title: "确定要删除这些技能吗？",
      confirm_description:
        "删除后，这个服务器里的所有人都将无法使用这些技能。你可以导入之前导出的配置文件来恢复它们。\n\n{names}",
      confirm: "删除技能",
      cancel: "取消",
      unchanged_title: "没有更改",
      unchanged_description: "你保留了所有技能。",
      success_title: "技能已移除",
      success_description: "已从这个服务器移除以下技能。如需恢复，请导入包含这些技能的配置文件。\n\n{names}",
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
    limit_description: "这个服务器最多可保存 {limit} 个技能。请先用`/skills remove`移除一个，再添加新技能。",
    duplicate_title: "名称已被占用",
    duplicate_description: "请换个名字，或用`/skills edit`更新这个技能。",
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
      settle: {
        name: "来评评理",
        prompt:
          "公平地考虑这场争论中各方的理由。用你所扮演角色的口吻说出自己的判断，讲清楚是哪一点让你做了决定。如果无法判断，就说说还缺哪些信息。",
      },
      hot_take: {
        name: "大胆开麦",
        prompt:
          "说一个出人意料又符合你性格的观点，简短说说理由。围绕下面的话题来讲，如果下面留空，就聊大家正在讨论的事。\n\n{input}",
      },
      previously: {
        name: "前情提要……",
        prompt: "用电视剧开场旁白的口吻，回顾最近发生的事。结尾从真实发生的事情里挑一个悬念，吊足大家的胃口。",
      },
      twist: {
        name: "剧情反转",
        prompt: "给当前的角色扮演场景加一个出人意料又合情合理的转折。情节要和前文连得上，怎么回应由参与者自己决定。",
      },
      quest: {
        name: "支线任务",
        prompt:
          "从这段对话里找灵感，设计一个简短有趣的挑战。给任务起个名字，定一个大家可以一起尝试完成的目标，再编一个任务奖励。",
      },
    },
  },
};
