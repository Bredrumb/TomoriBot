---
title: "ZONOS3-Mini"
---

ZONOS3-Mini speaks in the voice of a reference recording. TomoriBot can use the same persona sample
for voice messages and for Default and Minimal voice calls. Gemini Live uses its own voice preset.

## Connect the server

1. Start a ZONOS3-Mini server using the [upstream setup instructions](https://github.com/Zyphra/ZONOS3-Mini#readme).
   The default address on the same machine is `http://127.0.0.1:1919`.
2. In `/providers`, add a custom speech endpoint with API compatibility `openai-compatible-tts`.
   Enter the server's base URL and its token if authentication is enabled. For a development bot on
   loopback, include the host and port in `ALLOW_PRIVATE_NETWORK`. In Docker, use the address
   reachable from the bot container.
3. Add a speech model. You can give it a name for Discord or leave the ID blank. TomoriBot reads
   the model ID from `GET /v1/models` and checks for speaker uploads or the optional reference helper
   when you save the connection. To detect an existing endpoint, edit and save its connection in
   `/providers`. Under `/config` > `Models` > `Switch Models`, select the model for `TTS (Voice Clone)`.
4. Under `/config` > `Persona` > `Voice`, choose a persona and select a reference sample, or use
   `+ Add Sample` to upload a clean recording of one speaker. If you also configured Voice Design,
   select `Voice Clone` as the preferred source to use the recording.

## Try the voice

Use `/generate voice-message` with the persona's saved sample. On a stock server, TomoriBot sends the clip
to Zonos on first use and saves the speaker ID for later messages and calls. With the reference helper,
TomoriBot saves the encoded voice instead. A one-off clip applies only to the message you attach it to.

For a call, assign the sample to the main persona and follow the [voice chat setup](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel).
The first call can take longer while Zonos processes the clip during warm-up. Calls stream PCM
audio, and messages request WAV.

## Prepare full reference voices

If short phrases sound like gibberish with an uploaded sample, enable reference encoding on the Zonos host.
The optional TomoriBot helper uses `zac-encoder-cli`, `zac-encoder.gguf`, and `ssl-teacher.gguf`.
It encodes up to the first 60 seconds of a saved sample. TomoriBot keeps the codes with the sample for that connection.
Calls and voice messages can then use the voice after a Zonos restart.

1. Use a Zonos image containing `zac-encoder-cli`. From the TomoriBot checkout, build the helper with that image:
   ```sh
   docker build --build-arg ZONOS_IMAGE=tomori-zonos3-mini:cuda -t zonos-reference-helper servers/tts/zonos
   ```
2. Set `ZONOS_HELPER_TOKEN` in your shell to the bearer token you use for this speech connection.
   Mount the folder containing both encoder files and start the helper:
   ```sh
   docker run -d --name zonos-reference-helper --gpus all -p 127.0.0.1:1920:1920 \
     -e ZONOS_HELPER_TOKEN -v "/absolute/path/to/encoder:/encoder:ro" zonos-reference-helper --device gpu
   ```
   For CPU encoding, build from your CPU image, omit `--gpus all`, and pass `--device cpu`.
   With a native Zonos installation, put `zac-encoder-cli` on your PATH and run
   `python3 servers/tts/zonos/reference_helper.py --encoder-dir /absolute/path/to/encoder --device cpu`.
3. Route `/tomori/zonos/v1` and its subpaths on the speech hostname to the helper on port 1920.
   Keep your existing Zonos routes on port 1919 and forward the bearer token to the helper.
   If your base URL is `https://tts.example.com/speech`, route `https://tts.example.com/speech/tomori/zonos/v1`
   and its subpaths to the helper. Strip the `speech` prefix before forwarding.
   For a Cloudflare Tunnel, put the helper path rule before the general speech rule. Keep authentication on both.
4. Edit and save the connection in `/providers` with its token. Use `/voice join` or generate a voice message with a saved sample.
   The first use uploads the WAV and polls the helper. A call shows a preparation notice. The helper processes one distinct clip at a time.
   If it is busy with another voice, try again once that voice is ready.

Local codes live under `data/voice-samples/` beside the WAV. For S3 or GCS, grant the bot permission to read, write, list, and delete objects under the voice-sample prefix.
Deleting a sample also removes its saved codes. A one-off attachment uses the ordinary Zonos upload path.

## Delivery direction

If the server advertises mood steering at `GET /v2/controls`, the persona can choose a mood for
each spoken reply. To try it yourself, open `/generate voice-message`, use the same script twice,
and enter `calm` and then `excited` in `Delivery Direction`. Other choices are `happy`, `sad`, and
`angry`. Leave the field blank to hear the unsteered voice. After changing the server's steering
bundle, save the connection again in `/providers`.

A saved reference clip takes priority over a speaker ID entered in an older version. A persona with only an old built-in speaker can still use it. If Zonos loses a registered clip after a restart, TomoriBot registers it again on the next request.

If synthesis works with a built-in speaker but fails with a sample, check that your reverse proxy
allows `POST /v2/speakers` and forwards `X-TTS-Session-ID` on both registration and
`POST /v1/audio/speech`.
See the [Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md).
