---
title: "Breeze TTS 2 (C++)"
---

[Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp) は、英語と中国語（北京語）のボイスクローンとボイスデザインを行うエンジンです。セリフの中に笑い声などの効果音を入れたり、話し方の指示を別に記述したりできます。[モデルライセンス](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE)は研究および非商用のセルフホストを対象としています。

## サーバーを起動する
<!-- anchor: start-the-server -->

1. [リリースページ](https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases)からWindowsまたはLinuxのVulkanビルドをダウンロードし、展開して `breeze-server` が入っているフォルダーを開きます。
2. [GGUFファイル](https://huggingface.co/HoppouAI/Breeze-TTS-2.cpp/tree/main)から`breeze-tts-2-q4_k.gguf`を同じフォルダーにダウンロードします。公式ガイドの目安では、Q4_Kで約3 GB、Q8_0で約4 GBのVRAMが必要です。
3. そのフォルダーでサーバーを起動します。

```powershell
.\breeze-server.exe breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

```sh
./breeze-server breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

ビルド済みサーバーは、対応するNVIDIA、AMD、IntelのGPU上でVulkanを使用します。CPU推論を強制する場合は `--cpu` を追加してください。開発環境でTomoriBotを同じホスト上で動かす場合は、`ALLOW_PRIVATE_NETWORK` に `127.0.0.1:8137` を含め、`http://127.0.0.1:8137` を登録してください。

リモートのボットから接続する場合は、Breezeを認証付きリバースプロキシの背後に配置してください。サーバー自体には認証やレート制限がありません。`GET /health` と `POST /v1/audio/speech` を転送してください。[Cloudflare TunnelのTTSプロファイル](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/)を使用する場合は、Breeze用にTTSのパスを `^/(health|v1/audio/speech)$` に変更してください。プロキシのルートURLを入力し、プロキシで認証が必要な場合は認証トークンを入力してください。

## Breezeを登録する

1. `/providers` または `/personal providers` で `+ 新しいカスタムエンドポイントを追加` を選択します。サーバーのルートURLを入力し、`API互換性` で `Breeze TTS 2 (C++)` を選択します。
2. その接続で `音声` モデルを追加します。ボイスクローンとボイスデザインの両方を使う場合は `音声ソースモード` を `自動` のままにし、もう一方のモードを別エンジン用に残したい場合は単一のモードを選択してください。

サーバー登録の場合、音声モデルを追加すると、そのモデルが対応しているモードが有効になります。エンジンを切り替えるには `/config` > `モデル` > `モデルの切り替え` を開きます。自動音声返信を行うには、`ペルソナ` > `音声` で音声サンプルまたは声の説明を割り当ててください。

通話で使うには、メインペルソナにサンプルか声の説明を割り当て、[ボイスチャットの設定](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel)に従ってください。Breezeはデフォルトか最小モードの通話で音声をストリーミングします。

個人登録の場合、`/generate voice-message` の `model` オプションでエンドポイントを選択し、同じ実行時に `voice_sample` または `voice_design` を指定してください。サーバーに保存されているペルソナの音声素材は、サーバーに設定された音声出力先で使われます。

## 声をクローンして話し方を指示する

Breezeでは、ノイズのない参照音声クリップとその正確な書き起こしを使用します。サーバーのライブラリにサンプルを追加するとき、またはアップロードしたクリップ用に `/generate voice-message` のフォームが開いたときに書き起こしを入力してください。

保存済みのサンプルに書き起こしがない場合、TomoriBotはペルソナの次に利用できる音声ソースを使います。Breezeがほかの処理で使用中の場合は、通話では2回、ボイスメッセージでは最大約16秒間再試行します。

英語のセリフでは `[laugh]`、`[sigh]`、`[cough]`、`[clears throat]` を使用できます。中国語（北京語）では `[笑]`、`[叹气]`、`[咳嗽]`、`[清嗓子]` を使用します。セリフ全体の話し方を指定するには `話し方の指示（任意）` を使用してください。たとえば、そこに `Whisper the whole sentence softly` と入力し、セリフ欄には読み上げるセリフだけを入力します。
