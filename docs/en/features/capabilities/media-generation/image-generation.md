---
title: "Image Generation"
sidebar:
  order: 1
---

TomoriBot can generate images from a description or edit a reference image. Ask her in chat or use
`/generate image`. For manual [NovelAI](/features/integrations/novelai/#image-generation)
generation, use `/novelai generate image`.

:::tip
If a chat request does not produce an image, try `Write my own prompt` in
`/generate image`. It calls the image model directly,
even when the chat model cannot use tools.
:::

With `Draw what's happening now`, use `persona` to choose who plans and posts the image.
If you leave it blank, the main persona posts it. If you can't use the main persona here,
TomoriBot picks the first available persona. `Write my own prompt` ignores `persona`.

## Editing and references

Tell TomoriBot what to use from each image. For example, ask her to draw Mirri with the face
from her avatar, the outfit from the second attachment, and the style of the first. You can also
use stickers, emojis, and saved character sheets. If you name a person or persona without specifying
a source, TomoriBot prefers an available sheet and otherwise uses their avatar.

[NovelAI](/features/integrations/novelai/#image-generation) has dedicated reference controls.
For models that take images and instructions, TomoriBot describes which details to copy from each
image. How closely they match depends on the model.

:::tip
To edit an existing picture, reply to the message containing it and describe the change. This makes
the picture available even if the original message is far up the channel.
:::

To change part of a picture, name the area and describe its replacement. Inpainting is available
with a compatible [ComfyUI](/self-hosting/local-endpoints/setup-comfyui/) workflow or a server
NovelAI V4 or V4.5 model with Google credentials for locating the area. Extending the canvas
(outpainting) requires a compatible ComfyUI workflow.
The `nsfw` option hides the result behind a Discord spoiler; it does not change provider content
filters.

## Tag customization
<!-- anchor: tag-customization -->

Appearance and default tags can guide image generation. For example, if you ask "Generate an image
of me hugging you," TomoriBot can use your saved appearance and the persona's appearance to describe
both of you in the image.

- `/config` > `Persona` > `Image Generation Details`: the persona's appearance tags and character
  reference image. Default Tomori characters come with one. Giving the persona a new avatar
  removes it, so upload your own reference for the new look.
- `/personal config`: your appearance tags and character reference image. TomoriBot skips your
  reference image when your privacy level is Full. See
  [Personalization](/features/knowledge/personalization/).
- `/config` > `Models` > `Image Generation Defaults`: server-wide positive and negative tags.
  Negative tags depend on provider support.

TomoriBot tries to illustrate playful gestures in chat and in `/reward` and `/punish` by default.
Set `generate_image` to `false` on a command to skip the image, including when a persona returns
the gesture. Each exchange gets at most one picture. If the first gesture has no picture and
you left images on, the first reply can add one. A new command starts a new exchange.

- Open `/providers` or `/personal providers` and choose **Change Default Image Model**.
  **Automatic** uses the most recently enabled model that can draw from text.
- In `/config` > **Models** > **Image Generation Defaults**, choose **Change Default Style Snippet**.
  To override it for one gesture, search by name or purpose in `style_snippet`.

On supported models, TomoriBot requests smaller pictures for gestures to reduce provider
usage. Each picture made with the server's key counts once toward your image quota.
These settings apply only to gestures. Regular image generation keeps its usual model,
style and size.

TomoriBot draws both participants in a wide image and varies the pose,
props and expressions. For example, `/punish bonk` can use a toy hammer, a steel hammer or a wooden mallet.
For `/reward feed` and feeding in chat, she draws just the food in a square only when both
participants would be faceless stand-ins.

If you have no appearance tags or usable character reference, TomoriBot can send your server
avatar to a compatible image provider. If you haven't set a server avatar, she uses your global
Discord avatar. Full privacy skips both. NovelAI uses text descriptions for each character
to keep their appearances distinct.

If someone still needs a faceless stand-in, press `Who's THAT?` under the picture to find
the relevant appearance settings.

If the sender gave a reason, anyone who can see the gesture can press `Reason` to read it
for up to 30 days, even when there's no picture.

If the image fails, TomoriBot still posts the gesture. Press `Image Error` for a private explanation.
Details are available for up to 15 minutes. If the provider returned more information, `Show Full Error`
lets you read it when you used your own key. For a server key, you need `Manage Server`.

## Style snippets
<!-- anchor: style-snippets -->

In either mode of `/generate image`, use `style_snippet` to search saved styles by name or purpose.
Choose one, then describe the scene. With `Write my own prompt`, TomoriBot applies the snippet
directly to your prompt.

In chat, you can ask "Draw a quiet station in the Rainy Afternoon style." TomoriBot can also pick
a style from its description in chat or when you leave `style_snippet` blank in automatic mode.
In both cases she adds the snippet to the server's positive defaults.

Server managers can save up to 24 styles under `/config` > `Models` > `Image Generation Defaults`.
Anyone on the server can use them. Names keep their capitalization, so `Rainy Afternoon` and
`rainy afternoon` refer to the same style.

The chat model sees each name and purpose. The image provider receives the selected snippet's tags
or prose. Server managers can read the full text in the editor and in configuration exports.

## Tag lookup
<!-- anchor: tag-lookup -->

[Danbooru Search](/features/capabilities/tools-and-extensions/danbooru/) helps TomoriBot
find a character's appearance or outfit tags before generating an image, including cosplay requests.
The `Default + Image Generation Expert` system prompt preset encourages her to look up tags and choose
the appropriate prompt style.

## Setup and providers

Turn on `Image Generation` under
`/config` > `Plugins` > `Available Tools`. Open `Models` > `Switch Models` >
`Change Usable Image Models` in `/config` or `/personal config` and check the models TomoriBot can
choose from. She uses each model's purpose and supported features to pick one for your request.
See [Choosing image models](/features/setup-administration/providers-and-models/#choosing-image-models)
for registration and personal key settings.
