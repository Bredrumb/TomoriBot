---
title: "ZONOS3-Mini"
---

ZONOS3-Mini使用参考录音的声音说话。TomoriBot可以把同一份人格样本用于语音消息以及默认和精简通话。Gemini Live使用自己的预设语音。

## 连接服务器

1. 按[上游配置说明](https://github.com/Zyphra/ZONOS3-Mini#readme)启动 ZONOS3-Mini 服务器。同一台机器上的默认地址是 `http://127.0.0.1:1919`。
2. 在 `/providers` 中添加自定义语音端点，API 兼容性选择 `openai-compatible-tts`。输入服务器基础 URL；启用身份验证时还需输入令牌。开发环境的 bot 使用回环地址时，在 `ALLOW_PRIVATE_NETWORK` 中加入主机和端口。Docker 环境使用 bot 容器能访问的地址。
3. 添加语音模型。可以给它一个 Discord 显示名称，也可以将 ID 留空。保存连接时，TomoriBot会从`GET /v1/models`读取模型ID，并检查服务器是否支持上传说话者录音或启用了可选的参考音频编码服务。要检测已有端点，请在 `/providers` 中编辑并保存其连接。在 `/config` > `模型` > `切换模型` 中为 `TTS（声音克隆）`选择该模型。
4. 在 `/config` > `人格` > `语音` 中选择人格和参考样本，或使用 `+ 添加样本`上传清晰的单人录音。如果还配置了语音设计，请将首选来源设为 `声音克隆`以使用录音。

## 试用声音

使用`/generate voice-message`试用人格保存的样本。在未启用编码服务的服务器上，TomoriBot首次使用时会把录音发给Zonos，并保存声音ID供后续消息和通话复用。启用编码服务时，TomoriBot会保存编码后的声音。指令中临时附上的录音只用于该条消息。

通话时，请将样本分配给主人格，并按[语音聊天配置](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel)操作。首次通话预热时 Zonos 需要处理片段，可能耗时较长。通话使用流式 PCM 音频，消息请求 WAV 格式。

## 编码完整的参考音频

如果上传样本后合成的短句听不清，可以在Zonos主机上启用参考音频编码。TomoriBot提供的可选编码服务使用`zac-encoder-cli`、`zac-encoder.gguf`和`ssl-teacher.gguf`。它最多编码已保存样本的前60秒。TomoriBot会把当前连接生成的编码结果和样本一起保存。即使Zonos重启，通话和语音消息也能继续使用该声音。

1. 选择包含`zac-encoder-cli`的Zonos镜像。在TomoriBot代码目录中，用该镜像构建编码服务。

   ```sh
   docker build --build-arg ZONOS_IMAGE=tomori-zonos3-mini:cuda -t zonos-reference-helper servers/tts/zonos
   ```

2. 在当前shell中将`ZONOS_HELPER_TOKEN`设为这个语音连接使用的Bearer令牌。挂载包含两个编码器文件的目录，再启动编码服务。

   ```sh
   docker run -d --name zonos-reference-helper --gpus all -p 127.0.0.1:1920:1920 \
     -e ZONOS_HELPER_TOKEN -v "/absolute/path/to/encoder:/encoder:ro" zonos-reference-helper --device gpu
   ```

   如果使用CPU编码，请用CPU镜像构建，去掉`--gpus all`并传入`--device cpu`。如果是直接安装的Zonos，请将`zac-encoder-cli`加入`PATH`，然后运行`python3 servers/tts/zonos/reference_helper.py --encoder-dir /absolute/path/to/encoder --device cpu`。

3. 将语音服务域名上的`/tomori/zonos/v1`及其子路径转发到1920端口的编码服务。Zonos现有路由继续使用1919端口，并将Bearer令牌转发给编码服务。如果基础URL为`https://tts.example.com/speech`，请将`https://tts.example.com/speech/tomori/zonos/v1`及其子路径指向编码服务，并在转发时去掉`speech`前缀。在Cloudflare Tunnel中，将编码服务的路径规则放在通用语音规则前面，两条路由都要保留身份验证。

4. 在`/providers`中编辑连接，填入令牌并保存。运行`/voice join`，或用已保存的样本生成语音消息。TomoriBot首次使用时会上传WAV并轮询编码服务。加入通话时会显示准备提示。编码服务一次只处理一份录音。如果它正在处理另一份录音，请等该声音就绪后再试。

使用本地存储时，编码结果和WAV一起保存在`data/voice-samples/`中。如果使用S3或GCS，请授予bot读取、写入、列出和删除语音样本前缀下对象的权限。删除样本时，已保存的编码结果也会删除。临时附上的录音仍通过常规Zonos上传接口处理。

## 表现指示

如果服务器在 `GET /v2/controls` 中声明支持情绪控制，人格可以为每次语音回复选择情绪。要自行试用，请打开 `/generate voice-message`，使用相同台词两次，并在 `表现指示（可选）`中分别输入 `calm` 和 `excited`。其他选项有 `happy`、`sad` 和 `angry`。留空可听到未指定情绪的声音。更改服务器的控制包后，请在 `/providers` 中再次保存连接。

保存的参考片段优先于旧版本中输入的声音 ID。只有旧内置声音的人格仍可使用该声音。如果 Zonos 重启后丢失已注册片段，TomoriBot 会在下次请求时重新注册。

如果内置声音可以合成而样本失败，请检查反向代理是否允许 `POST /v2/speakers`，并在注册和 `POST /v1/audio/speech` 请求中转发 `X-TTS-Session-ID`。参阅 [Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md)。
