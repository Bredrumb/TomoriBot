---
title: "消息代理支持"
description: "通过PluralKit或PluralBuddy代理消息，让每位副人格或系统成员拥有自己的身份和个人记忆。"
sidebar:
  order: 3
---

TomoriBot支持[PluralKit](https://pluralkit.me/)和[PluralBuddy](https://pluralbuddy.app/)的代理消息。启用后，她会直接回复代理的Webhook消息，并将每位系统成员或副人格视为独立的人，各自拥有名字、资料和个人记忆。

## 如何启用

在发送消息的Discord账号上运行`/personal message-proxy`并选择服务：

- `/personal message-proxy service:pluralkit`
- `/personal message-proxy service:pluralbuddy`
- `/personal message-proxy service:none`关闭功能

设置跟随账号跨服务器生效，无需每位系统成员分别启用。如果不使用代理bot，请设为`none`，以免普通消息延迟。

:::tip
设为`none`不会删除TomoriBot已保存的副人格。仍可通过`/personal config identity:`和`/personal memories identity:`访问其资料和记忆，之后可重新启用服务。
:::

TomoriBot至少回复过某位副人格一次后，可以使用`identity`选项自定义其资料和记忆：

- `/personal config identity:`设置昵称、代词或外貌。
- `/personal memories identity:`查看或编辑个人记忆。

隐私等级、API密钥、配额和冷却等账号级设置仍属于主Discord账号，并同时适用于所有副人格。

## PluralKit与PluralBuddy

### PluralKit
<!-- anchor: pluralkit -->

无需额外设置。TomoriBot首次遇到成员时，会自动将其公开的PluralKit简介导入为初始记忆，并将公开代词导入资料。公开的系统描述也会包含在上下文中。

:::tip
首次验证成员后，TomoriBot不会重新读取其PluralKit简介。之后修改简介时，请使用`/personal memories identity:`更新保存的记忆。
:::

### PluralBuddy
<!-- anchor: pluralbuddy -->

副人格必须使用PluralBuddy的`webhook`或`both`代理模式，无法检测仅昵称模式。自部署用户需要先完成一次[PluralBuddy OAuth设置](/self-hosting/pluralbuddy-oauth/)，成员才能选择PluralBuddy。

（Tupperbox不受支持，因为它没有提供验证API供TomoriBot确认Webhook消息的发送者。有关验证和消息关联的技术细节，请参阅[消息代理架构](/architecture/integrations/message-proxy/)和[PluralKit适配器架构](/architecture/integrations/pluralkit/)。）
