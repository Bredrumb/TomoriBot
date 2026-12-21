---
title: "SillyTavernサポート"
# Keyword-rich <title> targeting "SillyTavern character cards in Discord"
# queries; replaces Starlight's default for this page only. H1 and sidebar
# keep the plain title.
head:
  - tag: title
    content: "TomoriBot | Use SillyTavern Character Cards in Discord"
# Hand-written search snippet; overrides the auto-derived description from
# routeData.ts middleware.
description: "TomoriBotを使用して、SillyTavernのキャラクターカードとプロンプトプリセットをDiscordにインポートします。既存のキャラクターをサーバーに持ち込みましょう。"
sidebar:
  order: 2
aiGenerated: true
---

TomoriBotは、[SillyTavern](https://github.com/SillyTavern/SillyTavern)からアセット（プロンプト構造を制御するプロンプトマネージャーのプリセット、キャラクター定義であるキャラクターカード、埋め込みキャラクターブックまたはスタンドアロンのワールドインフォファイルであるロアブック）をインポートできます。SillyTavernを使用したことがない場合は、このページをスキップしても問題ありません。

## キャラクターカードのインポート

`/persona import`を使用して、既存のSillyTavernキャラクターをDiscordに取り込みます。以下のものを受け入れます:

- `chara`または`char`メタデータが埋め込まれた **PNGカード**。
- ルートレベルのプロパティを持つ **v2スタイルのJSON** カード (`name`、`description`、`first_mes`)。
- **v3 JSON** カード (ネストされた`data`オブジェクトを含む`spec: "chara_card_v3"`)。
- **`.charx`アーカイブ** (キャラクターカードV3パッケージ)。

`.charx`ファイルは、`card.json`定義を含むZIPアーカイブです。TomoriBotは、`card.json`からキャラクターのテキストをインポートし、バンドルされたアセットファイル (アイコン、スプライト、オーディオ、ビデオ) をスキップします。`/config` > `ペルソナ` > アイデンティティとパーソナリティでアバターを設定し、`/config` > `ペルソナ` > スプライトでスプライトを追加できます。

アップロードされたファイルがTomoriBotメタデータのない有効なSillyTavernカードである場合、インポートによって自動的に変換されます。`/persona generate`にカードを渡して、キャラクターからインスピレーションを得た新しいペルソナを作成することもできます。

インポートは保存する前に検証されます (デフォルトの制限: テキストフィールドあたり5,000文字、属性200、片面あたり100のサンプルダイアログ、100のトリガーワード)。フィールドマッピングと変換の仕組みについては、[カードサポートアーキテクチャ](/en/architecture/integrations/sillytavern/card-support/) を参照してください。

:::tip
カードのキャラクターブックはそのペルソナの[ロアブック](/features/knowledge/memory/lorebooks/)になります。無効化されていたエントリは無効のまま保持されます。カードを再インポートすると、自分で追加したエントリを含め、そのペルソナのロアブック全体が置き換えられます。
:::

## キャラクターカードのエクスポート

ペルソナをSillyTavernに持ち込むには、`output_format` を `SillyTavern互換PNG` に設定して `/persona export` を使用します。カードにはアバター、性格、サンプル対話、ペルソナプロンプト、ペルソナのロアブックが含まれます。冒頭の挨拶は含まれないため、チャットを始める前にSillyTavern側で追加してください。

トリガー、ナッジ、音声設定、ロアブックのチャンネル制限など、TomoriBot固有の設定は除外されます。TomoriBotのペルソナ設定を保持するには、`TomoriBotカード` または `生のJSON` を選択してください。`TomoriBotバンドル` にはスプライトやキャラクターリファレンスのメディアに加え、割り当てられている音声リファレンス音声も含まれます。このZIPはTomoriBot独自の形式であるため、SillyTavernにはSillyTavern互換PNGをご利用ください。

## プロンプトプリセット
<!-- anchor: prompt-presets -->

SillyTavernプロンプトマネージャープリセットは、モデルに送信されるプロンプトの順序とレイアウトを制御します。`/config` > `プラグイン` > SillyTavernプリセットを開いて、プリセットをインポートしたり、個々のノードを切り替えたり、アクティブなプリセットを切り替えたり、デフォルトのフォーマットを復元したりできます。

### プリセットが制御するもの

- プロンプトの順序とマーカーの配置
- カスタムプロンプトノード
- ポストヒストリーおよび深度注入ノード
- インポートされたノードの初期有効状態

### プリセットで置き換えられないもの

プリセット構造によりレイアウトが促されます。それを埋めるテキストソースは置き換えられません。

- システム命令とペルソナフィールド: `/config` > `動作` > `一般的な動作`、`/config` > `ペルソナ` > 詳細、および`/config` > `ペルソナ` > アイデンティティとパーソナリティ。
- ライブチャット履歴と取得されたドキュメントコンテキスト。
- 自動コンテキスト: サーバーの記憶、絵文字とスタンプのデータ、参加者リスト、短期記憶。

### ネイティブブロックのマッピング

ネイティブブロックは、TomoriBotプロンプトコンポーネントに直接マップされます。

- `main`: アクティブなシステムプロンプト (`/config` > `動作` > `一般的な動作`、またはデフォルトのフォールバック)
- `charDescription`: `/config` > `ペルソナ` > アドバンスト
- `charPersonality`: `/config` > `ペルソナ` > `アイデンティティと性格`
- `dialogueExamples`: `/config` > `ペルソナ` > `アイデンティティと性格`
- `chatHistory`: ライブチャンネルメッセージ履歴
- `worldInfoBefore`および`worldInfoAfter`: 取得されたドキュメントコンテキスト (SillyTavernロアブックではありません)

### システムプロンプトルール

インポートされたプリセットがアクティブな場合、そのプリセットがシステムプロンプトを完全に制御します。TomoriBotの組み込みプロンプトおよび `/config` > `動作` > `一般的な動作` のカスタムプロンプトは送信されず、そこにあるシステムプロンプトのボタンはロックされます。カスタムプロンプトは保持され、`/config` > `プラグイン` > `SillyTavernプリセット` でプリセットをオフにすると再び適用されます。

### プリセットマクロ
<!-- anchor: preset-macros -->

プリセットノードにペルソナの詳細、最新のユーザーメッセージ、またはサーバー時刻を挿入するには、[プリセットマクロ](/features/prompt-macros/#sillytavern-preset-macros)を使用します。

### 条件付き指示
<!-- anchor: conditional-instructions -->

ペルソナに説明があるかどうかなどの値に基づいて指示を選択するには、[プリセット条件文](/features/prompt-macros/#preset-conditionals)を使用します。

### 互換性に関する注意事項

- `prompt_order`で無効になったノードは、`/config` > `プラグイン` > SillyTavernプリセットで有効になるまで非アクティブのままになります。空のコメントのみのノードは送信されません。
- マーカーの順序は厳格に適用されます。`chatHistory` を `dialogueExamples` の前に配置すると、チャット履歴が最初に配置されます。ワールドインフォマーカーは常時有効（Always On）のロアの位置を決めます。有効化されたロア、取得されたドキュメント、参加者の在席状況、および現在時刻は直近4発言ターンの近くに配置されます。最新または他チャンネルの短期記憶もそれらのメッセージの近くに配置され、設定されている場合はさらに近くに配置されます。
- 履歴後の挿入は、スタンドアロンのメッセージとして送信されるのではなく、既存の会話履歴にマージされます。
- 正規表現の後処理、プリセット定義のサンプリングパラメーター (温度、トップ-p)、および階層化されたプリセットはサポートされていません。従来のテキスト補完プリセットは、STのみのブロックが削除された状態でインポートされます。

`/help`で、Discordガイドとして`プラグイン`を選択し、次に`SillyTavernプリセット`を選択します。内部プリセット処理については、[プリセットシステムアーキテクチャ](/en/architecture/integrations/sillytavern/preset-system/)を参照してください。
