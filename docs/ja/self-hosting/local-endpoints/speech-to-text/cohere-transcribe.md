---
title: "Cohere Transcribeの文字起こし"
sidebar:
  order: 4
aiGenerated: true
---

小型のオープンウェイトモデル[Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano)で、TomoriBot向けの高速な音声認識を実行します。

TomoriBotは、CohereのvLLMイメージが提供するOpenAI互換の文字起こしエンドポイント（`POST /v1/audio/transcriptions`）を介して接続します。

## 必要なもの

- NVIDIA GPU、Docker、NVIDIA Container Toolkit。vLLMイメージにはCPUモードがありません。
- 対応する14言語のいずれかでの発話：アラビア語、中国語（標準中国語）、オランダ語、英語、フランス語、ドイツ語、ギリシャ語、イタリア語、日本語、韓国語、ポーランド語、ポルトガル語、スペイン語、ベトナム語。

## セットアップ

CohereのvLLMイメージでサーバーを起動します。

```bash
docker run -d --name cohere-asr --gpus all --ipc host -p 8000:8000 \
  -v ~/.cache/huggingface:/root/.cache/huggingface \
  -e VLLM_USE_V2_MODEL_RUNNER=1 \
  -e VLLM_MAX_AUDIO_DECODE_DURATION_S=4000 \
  -e VLLM_MAX_AUDIO_CLIP_FILESIZE_MB=700 \
  -e VLLM_MAX_AUDIO_DECODE_BYTES=536870912 \
  vllm/vllm-openai:cohere-asr-v2 \
  CohereLabs/cohere-transcribe-2.0-nano-vllm \
  --served-model-name cohere-transcribe-2.0-nano \
  --trust-remote-code \
  --gpu-memory-utilization 0.9
```

初回起動時にモデルがダウンロードされます。`docker logs -f cohere-asr`を実行し、`Application startup complete`が表示されるまで待ちます。エンドポイントURLはサーバーのルート（例：`http://127.0.0.1:8000`）です。

`--gpu-memory-utilization`は、vLLMが確保するGPUメモリの割合です。同じGPUでチャットモデルやTTSモデルも動かす場合は、`0.3`などに下げてください。

## TomoriBotへの登録

`/providers`を実行し、`新しいカスタムエンドポイントを追加`を選んで、文字起こしのAPI互換性を使用します。

- API互換性：`openai-compatible-transcription`
- `endpoint_url`：サーバーのルートURL

接続を保存したら、それを選択し、モデルのドロップダウンから`cohere-transcribe-2.0-nano`を文字起こしモデルとして追加します。`言語のヒント`には、話す言語のコード（`ja`や`en`など）を設定してください。このモデルは4秒未満の音声では言語の判定が苦手で、ボイスチャットの発話の多くはそれより短いためです。

その後、`/config` > モデル > モデルの切り替えを開き、登録したエンドポイントを選択して有効化します。

## 文字起こしを使う

登録後、TomoriBotはバックグラウンドで音声添付ファイルを文字起こしし、テキストをチャットコンテキストに追加します。文字起こしをチャットにも表示したい場合にのみ、`/config` > 動作 > 通知動作を使用します。
