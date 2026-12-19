---
title: "ZONOS3-Mini"
---

ZONOS3-Miniは参照音声の声で読み上げます。TomoriBotでは同じペルソナのサンプルをボイスメッセージとデフォルトまたは最小モードの通話に使えます。Gemini Liveは専用の音声プリセットを使います。

## サーバーに接続する

1. [提供元のセットアップ手順](https://github.com/Zyphra/ZONOS3-Mini#readme)に従ってZONOS3-Miniサーバーを起動します。同じマシンでのデフォルトアドレスは`http://127.0.0.1:1919`です。
2. `/providers`でAPI互換性が`openai-compatible-tts`のカスタム音声エンドポイントを追加します。サーバーのベースURLと、認証を有効にしている場合はトークンを入力します。ループバックを使う開発用ボットでは`ALLOW_PRIVATE_NETWORK`にホストとポートを含めます。Dockerではボットのコンテナーから到達できるアドレスを使います。
3. 音声モデルを追加します。Discord用の名前を付けるか、IDを空欄にできます。接続の保存時にTomoriBotは`GET /v1/models`からモデルIDを読み取り、話者のアップロードか、オプションの参照音声ヘルパーが使えるかを確認します。既存のエンドポイントを検出するには、`/providers`で接続を編集して保存し直します。`/config` > `モデル` > `モデルの切り替え`で`TTS（ボイスクローン）`にモデルを選択します。
4. `/config` > `ペルソナ` > `音声`でペルソナと参照サンプルを選ぶか、`+ サンプルを追加`で1人の話者のクリアな録音をアップロードします。ボイスデザインも設定している場合、録音を使うには優先ソースに`ボイスクローン`を選択します。

## 音声を試す

`/generate voice-message`でペルソナに保存したサンプルを使います。標準構成のサーバーでは、初回使用時にTomoriBotはクリップをZonosに送信し、以降のメッセージと通話で再利用する話者IDを保存します。参照音声ヘルパーを使う場合はエンコード済みの音声を保存します。コマンドに添付した一時的なクリップはそのメッセージにのみ適用されます。

通話ではメインペルソナにサンプルを割り当て、[ボイスチャットの設定](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel)に従ってください。初回の通話は準備中にZonosがクリップを処理するため、時間がかかる場合があります。通話ではPCMをストリーミングし、メッセージにはWAVを要求します。

## 参照音声をエンコードする

アップロードしたサンプルで短いフレーズが聞き取れない場合は、Zonosのホストで参照音声のエンコードを有効にします。オプションのTomoriBotヘルパーは、`zac-encoder-cli`、`zac-encoder.gguf`、`ssl-teacher.gguf`を使います。保存済みのサンプルは先頭から最大60秒をエンコードし、TomoriBotがその接続用のコードをサンプルと一緒に保持します。Zonosを再起動した後も、その声を通話やボイスメッセージに使えます。

1. `zac-encoder-cli`が入ったZonosイメージを使います。TomoriBotのチェックアウトから、そのイメージを指定してヘルパーをビルドします。
   ```sh
   docker build --build-arg ZONOS_IMAGE=tomori-zonos3-mini:cuda -t zonos-reference-helper servers/tts/zonos
   ```
2. この音声接続で使うBearerトークンをシェルで`ZONOS_HELPER_TOKEN`に設定します。エンコーダーのファイル2つを含むフォルダーをマウントし、ヘルパーを起動します。
   ```sh
   docker run -d --name zonos-reference-helper --gpus all -p 127.0.0.1:1920:1920 \
     -e ZONOS_HELPER_TOKEN -v "/absolute/path/to/encoder:/encoder:ro" zonos-reference-helper --device gpu
   ```
   CPUでエンコードするには、CPU用のZonosイメージからヘルパーをビルドし、`--gpus all`を省略して`--device cpu`を指定します。Zonosをネイティブにインストールしている場合は、`zac-encoder-cli`をPATHに追加して`python3 servers/tts/zonos/reference_helper.py --encoder-dir /absolute/path/to/encoder --device cpu`を実行します。
3. 音声サービスのホスト名で、`/tomori/zonos/v1`とその配下のパスをポート1920のヘルパーに転送します。既存のZonosルートはポート1919への転送を維持し、ヘルパーにもBearerトークンを転送してください。ベースURLが`https://tts.example.com/speech`の場合は、`https://tts.example.com/speech/tomori/zonos/v1`とその配下のパスがヘルパーに届くようにし、転送前に`speech`プレフィックスを取り除きます。Cloudflare Tunnelではヘルパーのパスルールを音声サービスの共通ルールより前に置き、両方の認証を維持します。
4. `/providers`で接続を編集し、トークンを設定して保存します。`/voice join`を使うか、保存済みサンプルでボイスメッセージを生成してください。初回はWAVをアップロードし、ヘルパーに進捗を問い合わせます。通話では準備中の通知が表示されます。ヘルパーは異なるクリップを1つずつ処理します。ほかの声を処理中の場合は、準備ができてから再試行してください。

ローカルでは、音声コードは`data/voice-samples/`のWAVと同じ場所に保存されます。S3やGCSを使う場合は、音声サンプル用のプレフィックス配下のオブジェクトを読み取り、書き込み、一覧表示、削除できる権限をボットに付与します。サンプルを削除すると、保存済みのコードも削除されます。1回限りの添付ファイルは、通常のZonosアップロードを使います。

## 話し方の指示

サーバーが`GET /v2/controls`で感情の制御に対応していると示す場合、ペルソナは応答ごとに感情を選べます。試すには`/generate voice-message`で同じセリフを2回使い、`話し方の指示（任意）`に`calm`、次に`excited`を入力します。他に`happy`、`sad`、`angry`を選べます。制御しない声を聞くには空欄にします。サーバーの制御バンドルを変更した後は、`/providers`で接続を保存し直してください。

保存済みの参照クリップは旧バージョンで入力した話者IDより優先されます。古い組み込み話者だけを持つペルソナはそのまま使用できます。再起動後にZonosが登録済みクリップを失った場合、TomoriBotは次のリクエストで再登録します。

組み込み話者では合成できるのにサンプルでは失敗する場合は、リバースプロキシが`POST /v2/speakers`を許可し、登録時と`POST /v1/audio/speech`の両方で`X-TTS-Session-ID`を転送するか確認してください。[Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md)も参照してください。
