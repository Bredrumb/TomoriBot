---
title: "Setup: ComfyUI"
aiGenerated: false
sidebar:
  label: "ComfyUI"
  order: 3
---

TomoriBot can generate images and videos through your own
[ComfyUI](https://github.com/comfyanonymous/ComfyUI) instance. It drives ComfyUI by
submitting an API-format workflow with your prompt/size substituted in, then polls
ComfyUI's `/history` endpoint until the output is ready.

To author or edit a TomoriBot-compatible workflow (the `{TOMORI_*}` placeholders), use the
[workflow README](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows)
on GitHub.

:::note[No env vars needed]
ComfyUI is registered through Discord slash commands and stored encrypted in the database.
See the [local endpoints hub](/self-hosting/local-endpoints/).
:::

## Hardware requirements

Image and video generation is GPU-bound: the heavy cost is VRAM (your graphics card's
memory, separate from system RAM), determined by the model checkpoint your workflow loads.
An NVIDIA GPU is strongly recommended. The two workflows TomoriBot ships need:

| Bundled workflow | Base model | Practical VRAM | Notes |
|---|---|---|---|
| Anima turbo (image) | Anima Turbo v1.1 (2B), bf16 | ~8 GB workable · 12 GB+ comfortable | The 4.2 GB model plus a 1.2 GB text encoder, at 10 steps plus a short 2x upscale pass. A character reference adds about half again to generation time. |
| Anima detailed (image) | Anima Aesthetic v1.1 (2B), bf16 | ~8 GB workable · 12 GB+ comfortable | Same memory as turbo, but 30 steps plus face and hand detailers, so several times slower per image. Other Anima models are in the [model folder](https://huggingface.co/circlestone-labs/Anima/tree/main/split_files/diffusion_models); the workflow README covers switching. |
| WAN i2v loop (video) | Wan 2.2 14B, fp8 + 4-step LightX2V LoRAs | ~16 GB workable · 24 GB+ comfortable | Heaviest option expect minutes per clip. Offload the UMT5 text encoder to RAM (`t5_cpu`, needs 24 GB+ system RAM) on smaller cards. |

The Wan checkpoint is already fp8-quantized to fit consumer cards. If you have less
VRAM, swap the UNET for a smaller quant and enable ComfyUI's `--lowvram` / CPU offload. CPU-only diffusion is
impractical (many minutes per image, worse for video) and can exceed TomoriBot's poll window,
so a GPU is effectively required for regular use.

:::tip[Going lower: pick a GGUF quant]
To shrink further, download a
GGUF build of the model from Hugging Face: the code in names like `Q4_K_M` / `Q5_K_M` is the
bits-per-weight, and 4-bit (Q4) or 5-bit (Q5) is the usual sweet spot with most of the quality
for a fraction of the fp8/fp16 footprint. Loading
GGUF UNETs in ComfyUI needs the [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) custom
node.
:::


## 1. Run ComfyUI with the API enabled

Install ComfyUI per [its README](https://github.com/comfyanonymous/ComfyUI). For a bot on the same
machine, or a Cloudflare Tunnel connector on this PC, keep it on loopback:

```sh
python main.py --listen 127.0.0.1 --port 8188
```

For the separately hosted production bot, follow the [Cloudflare Tunnel guide's ComfyUI profile](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).
It provides a public HTTPS endpoint while ComfyUI stays on loopback. Use its tunnel URL when
registering below; review the guide's [known risks](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/#known-risks) if you share it without authentication.

For a bot in Docker or on a trusted LAN, binding to `0.0.0.0` lets the bot reach the host's port.
Restrict access with the host firewall; anyone who can reach an unauthenticated ComfyUI can submit workflows.
Non-production TomoriBot also needs `ALLOW_PRIVATE_NETWORK` to admit the endpoint's host and port.
Confirm the local API responds:

```sh
curl http://127.0.0.1:8188/system_stats
```

If you want to test, load the model checkpoints your chosen workflow expects and do one manual generation in the
ComfyUI web UI to confirm it works end to end before wiring up TomoriBot.

## 2. Grab a TomoriBot workflow

Download a ready-to-use API-format workflow. Examples can be found in the repo under
[`assets/comfyui-workflows/`](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows):

| Workflow | Modes |
|----------|-------|
| Anima turbo (image, fast) : `tomoribot-anima-image-turbo.json` | text to image, character reference, inpaint/outpaint |
| Anima detailed (image, slower, face and hand detailers) : `tomoribot-anima-image-detailed.json` | text to image, character reference, inpaint/outpaint |
| MOSS standard (image, prompt rewritten by a multimodal encoder) : `tomoribot-moss-image.json` | text to image, character reference |
| MOSS detailed (image, slower, 2x upscale with face and hand detailers) : `tomoribot-moss-image-detailed.json` | text to image, character reference |
| WAN i2v loop (video) : `tomoribot-wan-i2v-loop-video.json` | image-to-video |

Each workflow needs specific custom nodes and model files in specific ComfyUI folders. The
[workflow README](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows) lists
them for the Anima and MOSS workflows, with download links and the folder each file goes in.
Install those before registering, or generation fails with a missing node or `Value not in list`
error.

These are API format (the JSON ComfyUI exports via *Save (API Format)*), not the regular
UI-save format. If you author your own, it must contain the `{TOMORI_*}` placeholders
TomoriBot substitutes (prompt, width/height, seed, reference images, etc.). See the
[workflow README](https://github.com/Bredrumb/TomoriBot/tree/main/assets/comfyui-workflows) and the
`Custom Endpoints` page under `Providers` in `/help`.

## 3. Register it in Discord

Run `/providers` or `/personal providers` and choose `+ Add New Custom Endpoint`.

| Field | Value for ComfyUI |
|-------|-------------------|
| `Endpoint Label` | A name you choose, e.g. `home-comfy` |
| `Endpoint URL` | Use `http://127.0.0.1:8188` on the same machine or your tunnel URL, e.g. `https://engine.example.com`. Omit `/v1`. |
| `API Compatibility` | `ComfyUI` |
| `Auth Token` | Leave blank unless your endpoint's gateway requires a client key |

Select the saved connection and choose `+ Add new Image Model` or `+ Add new Video Model` to match
your workflow. Enter the checkpoint's exact code name and upload the workflow `.json` from Step 2
in `ComfyUI Workflow`.

For images, fill in `Purpose/Description` so Tomori knows when to choose this workflow.
For example, describe Anima turbo as "Fast anime sketches and outfit edits" and Anima detailed
as "Finished anime portraits with detailed faces and hands."

For the Anima workflows, tick `Text to image`, `Reference image`, and `Inpainting` under
`Image Capabilities`. `Reference image` is what lets Tomori draw a user or persona from their
character reference.

Open `/config` for a server connection or `/personal config` for your own. Under `Models` >
`Switch Models` > `Change Usable Image Models`, check each workflow Tomori can choose in chat.
To test a specific workflow, select its model in `/generate image`. New video models activate
automatically.

## Troubleshooting

- **Unreachable on add:** For production, check the tunnel, `/system_stats` route, and client key if your gateway requires one.
  For Docker or a trusted LAN, check the listener, firewall, host address, and TomoriBot's private-network opt-in.
- **Generation never completes:** TomoriBot polls `/history` until the output appears. Cold
  starts and large models on CPU can exceed the poll window.
- **Prompt/size ignored or wrong output size:** the workflow is missing the required
  `{TOMORI_*}` placeholders, or you uploaded a UI-format export instead of API format.
- **Missing node or `Value not in list`:** a custom node pack or model file from the
  workflow README is not installed, or a model file was renamed. Install it, restart ComfyUI, and
  try again. You don't need to re-upload the workflow.
- **Wrong capability:** an `image` workflow registered under `video` (or vice-versa) won't
  run. Re-add it under the matching capability.
