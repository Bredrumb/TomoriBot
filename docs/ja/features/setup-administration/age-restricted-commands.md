---
title: "年齢制限のあるコマンド"
sidebar:
  order: 3
aiGenerated: true
---

TomoriBotは、成人専用の`/nsfw`コマンドカテゴリをDiscordの組み込みの年齢制限の背後に保持しており、オプトインするまで非表示になっています。このページでは、それらにアクセスする方法と動作する場所について説明します。

TomoriBotは生成されるチャット、画像、動画にコンテンツフィルターを追加しません。生成できる内容はプロバイダーとモデルによって異なります。画像と動画の生成はサーバーの機能設定にも依存し、`/nsfw`コマンドカテゴリでは制限されません。[Danbooru検索](/features/capabilities/tools-and-extensions/danbooru/)など、他の機能には独自の制限があります。

## 年齢制限のあるコマンドを有効にする

1. Discordで、`User Settings` > `Privacy & Safety`を開きます。
2. `Allow access to age-restricted commands in apps`をオンにします。18歳以上である必要があります。
3. `Age-Restricted Channel`とマークされたチャネルで年齢制限のあるコマンドを実行します。チャンネルをマークするには、チャンネルを右クリックし、`Edit Channel`を選択し、`Age-Restricted Channel`をオンにします (チャンネルの管理権限が必要です)。

コマンドが制限されており、チャネルに年齢制限のマークが付けられていない場合、Discordはコマンドを表示または実行できません。

:::tip
`/nsfw`はデフォルトで管理者専用で、NSFWペルソナのコマンドも含まれます。`/nsfw persona default`はNSFWプリセットを一覧表示し、`/nsfw persona import`はNSFWとマークされたペルソナを受け入れます。通常の`/persona`コマンドではこれらは非表示または拒否されます。
:::

## 制限されている内容

- **NSFWコンテンツ設定**：`/nsfw jailbreaks`は、厳しすぎる*プロバイダー側*のコンテンツフィルターに対する回避策を切り替えます。詳細は[動作の微調整](/ja/features/chatting-personality/behavior-tweaking/#検閲なしの出力)をご覧ください。

年齢制限のあるコンテンツは成人ユーザー専用です。責任を持って利用し、Discordの[コミュニティガイドライン](https://discord.com/guidelines)に従ってください。`/help`コマンドで`動作`、次に`年齢制限コマンド`を選択すると、Discord内で同じガイドを確認できます。
