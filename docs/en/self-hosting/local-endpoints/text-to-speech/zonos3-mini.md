---
title: "ZONOS3-Mini"
---

ZONOS3-Mini speaks in the voice of a reference recording. TomoriBot uses the same persona sample for
voice messages and for streaming `Default` and `Minimal` calls. Gemini Live uses its own voice preset.

## Connect the server

1. Start a ZONOS3-Mini server with the [upstream setup instructions](https://github.com/Zyphra/ZONOS3-Mini#readme).
   On the same machine it listens on `http://127.0.0.1:1919`.
2. In `/providers`, add a custom speech endpoint with API compatibility `openai-compatible-tts`. Enter
   the base URL and its token if authentication is on. For a development bot on loopback, add the host
   and port to `ALLOW_PRIVATE_NETWORK`. In Docker, use an address the bot container can reach.
3. Add a speech model. The name is optional: TomoriBot reads the model ID from `GET /v1/models` and
   detects speaker uploads and the reference helper when you save. Edit and save an older connection
   to detect them again. Select the model for `TTS (Voice Clone)` under `/config` > `Models` > `Switch Models`.
4. Under `/config` > `Persona` > `Voice`, select a reference sample or use `+ Add Sample` to upload a
   clean recording of one speaker. If you also set up Voice Design, choose `Voice Clone` as the
   preferred source.

Try it with `/generate voice-message`, then follow [Set Up Voice Chat](/features/capabilities/voice-chat/setup/)
for calls. The first use sends the clip to Zonos and saves the speaker ID, so the first call can take
longer to warm up. A one-off clip applies only to the message it is attached to.

## Prepare full reference voices

If short phrases sound like gibberish, run the optional reference helper. It encodes up to the first
60 seconds of a sample with `zac-encoder-cli`, `zac-encoder.gguf`, and `ssl-teacher.gguf`, and
TomoriBot keeps the codes so the voice survives a Zonos restart.

1. Build the helper from a Zonos image that contains `zac-encoder-cli`:
   ```sh
   docker build --build-arg ZONOS_IMAGE=tomori-zonos3-mini:cuda -t zonos-reference-helper servers/tts/zonos
   ```
2. Set `ZONOS_HELPER_TOKEN` to the bearer token of this speech connection. Mount the folder with both
   encoder files and start the helper:
   ```sh
   docker run -d --name zonos-reference-helper --gpus all -p 127.0.0.1:1920:1920 \
     -e ZONOS_HELPER_TOKEN -v "/absolute/path/to/encoder:/encoder:ro" zonos-reference-helper --device gpu
   ```
   For CPU, build from your CPU image, omit `--gpus all`, and pass `--device cpu`. With a native Zonos
   install, put `zac-encoder-cli` on your PATH and run
   `python3 servers/tts/zonos/reference_helper.py --encoder-dir /absolute/path/to/encoder --device cpu`.
3. Route `/tomori/zonos/v1` and its subpaths to the helper on port 1920, and keep the other routes on
   port 1919. Forward the bearer token to both. With a base URL of `https://tts.example.com/speech`,
   route `https://tts.example.com/speech/tomori/zonos/v1` and strip the `speech` prefix. In a
   Cloudflare Tunnel, put the helper rule before the general speech rule.
4. Save the connection again in `/providers`. The next voice message or `/voice join` uploads the WAV
   and waits for the helper. It encodes one clip at a time, so if it is busy, try again once the
   other voice is ready.

Codes are stored beside the WAV under `data/voice-samples/`. For S3 or GCS, let the bot read, write,
list, and delete objects under the voice-sample prefix. Deleting a sample deletes its codes.

## Delivery direction

If the server offers mood steering at `GET /v2/controls`, the persona picks a mood for each reply. To
compare, run `/generate voice-message` twice with the same script and `calm`, then `excited`, in
`Delivery Direction`. Other moods are `happy`, `sad`, and `angry`. Save the connection again after
changing the server's steering bundle.

## Troubleshooting

- **A built-in speaker works but a sample fails:** let your reverse proxy pass `POST /v2/speakers`
  and forward `X-TTS-Session-ID` on registration and on `POST /v1/audio/speech`. See the
  [Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md).
- **Zonos forgot a clip after a restart:** TomoriBot registers it again on the next request.
- **An older persona uses a speaker ID:** a saved reference clip takes priority. A persona with only
  a built-in speaker keeps using it.
