---
title: "ボイスチャットの設定"
sidebar:
  label: "設定"
  order: 1
aiGenerated: true
---

TomoriBotはサーバーのボイスチャンネルに参加し、参加者全員の話を聞いて、メインペルソナまたはオルタとして音声で答えます。「デフォルト」と「最小」の通話では、聞き取り、返答の作成、読み上げにそれぞれ1つずつ、合計3つのモデルを使います。どのモデルも、ホスト型サービスを使うか、自分のコンピューターで動かせます。

## 実演
<!-- anchor: live-demo -->

<iframe
  src="https://www.youtube-nocookie.com/embed/aT7w9wrhPQ8"
  title="TomoriBot Voice Chat live demo"
  style="display: block; width: 100%; aspect-ratio: 16/9; border: 0; border-radius: 12px;"
  loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin"
  allow="encrypted-media; picture-in-picture; fullscreen"
  allowfullscreen
></iframe>

[YouTubeで実演を見る](https://youtu.be/aT7w9wrhPQ8)

## サーバーの設定
<!-- anchor: set-up-the-server -->

1. `/providers`で、使うキーやエンドポイントを追加します。
2. `/config` > `モデル` > `モデルの切り替え`で、返答用のモデル、話す言語に対応した`音声認識`モデル、`TTS（ボイスデザイン）`か`TTS（ボイスクローン）`のモデルを選びます。
3. `/config` > `ペルソナ` > `音声`で、通話したいペルソナごとに声を保存します。音声モデルに応じて、声の説明、参照音声、名前付き音声のいずれかを使えます。
4. `/config` > `プラグイン` > `利用可能なツール`で`ボイスメッセージとボイスチャット`にチェックを入れます。
5. ボイスチャンネルでボットに`チャンネルを見る`、`接続`、`発言`、`メッセージを送信`の権限を付与します。文字起こしを表示する場合は`ウェブフックの管理`も付与します。

「デフォルト」と「最小」の通話では、サーバー管理者が`/config` > `チャンネル` > `チャンネルの個別設定`でボイスチャンネルごとに返答用のモデル、プロンプト、コンテキストノートを設定できます。発言者がテキストの返答に自分のキーを使う場合は、その人が選んだモデルが優先されます。ペルソナごとに設定したモデルも、チャンネルのモデルより優先されます。

[Gemini Live](/features/capabilities/voice-chat/gemini-live/)での1対1の通話には、専用のモデルを使います。

## 自分のキーで使うための設定
<!-- anchor: set-up-for-your-own-use -->

サーバーの設定が済んだら、どのメンバーも自分が話すときに自分のキーを使えます。TomoriBotはあなたの発言を聞き取って返答するときにあなたのモデルを使い、ほかの参加者にはそれぞれの設定を使います。サーバーで個人のキーが必須なら、通話に参加する前に設定してください。

1. `/personal providers`で、自分のキーやエンドポイントを追加します。
2. `/personal config` > `モデル` > `モデルの切り替え`で、返答用のモデル、`音声認識`モデル、`TTS（ボイスデザイン）`か`TTS（ボイスクローン）`のモデルを選びます。選ばなかったモデルにはサーバーのモデルが使われます。ただし、サーバーで個人のキーが必須の場合は使われません。
3. `/personal config` > `モデル` > `フォールバック`の`サーバーモデルのフォールバック`で、自分のプロバイダーに障害が起きたときにサーバーのモデルへ切り替えるかを選びます。

## 音声モデルを選ぶ
<!-- anchor: choose-speech-models -->

Google、OpenRouter、ElevenLabs、Vertex AIはホスト型の音声モデルを提供しています。それぞれの対応範囲は[音声：TTSとSTT](/features/capabilities/media-generation/tts-and-stt/#text-to-speech)を参照してください。

| 音声認識モデル | 通話での動作 |
|---|---|
| ElevenLabs Scribe v3・v2、Google Gemini 3.5 Transcribe | 話している間に文字起こしします。使用中のキーの所有者にリアルタイム料金が請求されます |
| 手動リアルタイム文字起こしに対応したOpenAI互換のカスタムエンドポイント | 話している間に文字起こしします |
| Vertex AI、OpenRouter、その他のカスタムエンドポイント | 話が途切れるたびに、その区間を文字起こしします |

ストリーミングのリクエストが失敗した場合、TomoriBotは保存済みの区間を1回のリクエストで文字起こしします。

ローカルエンジンは自分のコンピューターで動き、使うたびに料金がかかることはありません。ストリーミング対応のエンジンは、返答の音声がすべてできあがる前に読み上げを始めるため、返答が早く聞こえます。

### ローカルのテキスト読み上げ
<!-- anchor: local-text-to-speech -->

| エンジン | ボイスクローン | ボイスデザイン | 対応言語 | 通話でのストリーミング |
|---|---|---|---|---|
| [Breeze TTS 2](/self-hosting/local-endpoints/text-to-speech/breeze/) | 対応 | 対応 | 英語、中国語（普通話） | 対応 |
| [ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/) | 対応 | 非対応 | [開発元の資料を参照](https://github.com/Zyphra/ZONOS3-Mini#readme) | 対応 |
| [Qwen3-TTS](/self-hosting/local-endpoints/text-to-speech/qwen3tts/) | 対応 | 対応 | 多言語 | NVIDIAのみ |
| [VoxCPM2](/self-hosting/local-endpoints/text-to-speech/voxcpm2/) | 対応 | 対応 | 30言語 | 対応 |
| [Fish Audio S2 Pro](/self-hosting/local-endpoints/text-to-speech/fishs2/) | 対応 | 非対応 | 多言語 | 対応 |
| [CosyVoice 3](/self-hosting/local-endpoints/text-to-speech/cosyvoice3/) | 対応 | 非対応 | 9言語 | 有効化が必要 |
| [MOSS-TTS](/self-hosting/local-endpoints/text-to-speech/moss/) | 対応 | 英語、中国語 | 多言語 | 非対応 |
| [Chatterbox](/self-hosting/local-endpoints/text-to-speech/chatterbox/) | 対応 | 非対応 | 英語 | 非対応 |
| [IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/)（v5 Small、v4.1） | 対応 | 対応 | 日本語 | 非対応 |

[TTSエンジンの比較](/self-hosting/local-endpoints/text-to-speech/comparison/)では、サンプルを聞いて速度を比較できます。

### ローカルの音声認識
<!-- anchor: local-speech-to-text -->

| エンジン | 対応言語 | 発話中の文字起こし |
|---|---|---|
| [WhisperX](/self-hosting/local-endpoints/speech-to-text/whisperx/) | 多言語 | 対応 |
| [whisper.cpp](/self-hosting/local-endpoints/speech-to-text/whispercpp/) | 多言語 | 非対応。発話が途切れてから処理します |
| [KoboldCPP](/self-hosting/local-endpoints/speech-to-text/koboldcpp/) | 多言語 | 非対応。発話が途切れてから処理します |
| [Cohere Transcribe](/self-hosting/local-endpoints/speech-to-text/cohere-transcribe/) | 14言語 | 非対応。発話が途切れてから処理します |

ボットをセルフホストする場合は、[ローカルのターン検出](/self-hosting/local-endpoints/turn-detection/)を使うと、話し終わったタイミングを判定しやすくなります。

ホスト型のボットで自分のエンジンを使うには、[Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/)などを使い、公開HTTPSでボットがアクセスできるアドレスを登録してください。

## 初めての通話を始める
<!-- anchor: start-your-first-call -->

ボイスチャンネルに参加し、`/voice join`を実行します。オルタと通話するには、`persona`の一覧から相手を選んでください。TomoriBotは3つのモデルをウォームアップし、準備ができたら非公開の返信で知らせます。続いて[通話で話す](/features/capabilities/voice-chat/talking-in-a-call/)を参照してください。返答がない場合は[トラブルシューティング](/features/capabilities/voice-chat/troubleshooting/)を参照してください。
