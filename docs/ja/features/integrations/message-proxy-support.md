---
title: "メッセージプロキシ対応"
description: "PluralKitまたはPluralBuddyのプロキシメッセージをTomoriBotで使用し、各オルタやシステムメンバーに固有のアイデンティティと個人の記憶を持たせます。"
sidebar:
  order: 3
---

TomoriBotは[PluralKit](https://pluralkit.me/)と[PluralBuddy](https://pluralbuddy.app/)のプロキシメッセージに対応しています。有効にすると、プロキシされたWebhookメッセージに直接返信し、各システムメンバーやオルタをそれぞれ名前、プロフィール、個人の記憶を持つ別の人として扱います。

## 有効にする

`/personal message-proxy`を実行し、サービスを選択します。

- `/personal message-proxy service:pluralkit`
- `/personal message-proxy service:pluralbuddy`
- `/personal message-proxy service:none`で無効化

メッセージを送信するDiscordアカウントで実行してください。設定はサーバーをまたいで適用されるため、システムメンバーごとの設定は不要です。プロキシBotを使用しない場合、通常のメッセージが遅れないよう`none`のままにしてください。

:::tip
サービスを`none`にしても、TomoriBotに保存済みのオルタは削除されません。プロフィールと記憶は`/personal config identity:`と`/personal memories identity:`から引き続き利用でき、後でサービスを再び有効にしても失われません。
:::

TomoriBotがオルタに一度返信すると、`identity`オプションでプロフィールや記憶を設定できます。

- `/personal config identity:`でオルタのニックネーム、代名詞、外見を設定
- `/personal memories identity:`でオルタの個人の記憶を表示または編集

プライバシーレベル、APIキー、割り当て、クールダウンなどのアカウント全体の設定はメインのDiscordアカウントに残り、すべてのオルタに適用されます。

## PluralKitとPluralBuddy

### PluralKit
<!-- anchor: pluralkit -->

追加設定なしで動作します。TomoriBotが初めてメンバーに出会うと、公開されたPluralKitの自己紹介を最初の記憶として、公開された代名詞をプロフィールに自動的に取り込みます。公開されたシステムの説明もコンテキストに含まれます。

:::tip
TomoriBotはメンバーを初めて検証した後、PluralKitの自己紹介を再読込しません。後で自己紹介を編集した場合は、`/personal memories identity:`で保存された記憶を更新してください。
:::

### PluralBuddy
<!-- anchor: pluralbuddy -->

オルタはPluralBuddyの`webhook`または`both`プロキシモードを使用する必要があります（ニックネームのみのモードは検出されません）。セルフホストの場合、ユーザーがPluralBuddyを選択する前に[PluralBuddy OAuthのセットアップ](/self-hosting/pluralbuddy-oauth/)を一度完了する必要があります。

*（Tupperboxは、Webhookメッセージの送信者をTomoriBotが確認するための検証APIを提供していないため、対応していません。検証とメッセージの照合については[メッセージプロキシのアーキテクチャ](/architecture/integrations/message-proxy/)と[PluralKitアダプターのアーキテクチャ](/architecture/integrations/pluralkit/)を参照してください。）*
