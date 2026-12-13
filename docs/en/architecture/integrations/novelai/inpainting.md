---
title: "NovelAI Inpainting Pipeline"
aiGenerated: true
---

The `generate_image` tool offers NovelAI inpainting for a server V4 or V4.5 model when the
server has Google credentials. The tool sends the selected image to both providers. Personal
NovelAI selections cannot spend the server's Google credentials.

## Flow and ownership

1. `generateImageTool.ts` checks the selected model and resolves `edit.media_id` against the
   conversation. Inpainting needs an existing region in `edit.target` and replacement content in
   `prompt`. It accepts one source image without character prompts or extra references.
2. `executeNaiImage.ts` checks credentials and reserves image quota. `imageExtractor.ts` loads
   the requested image from the message, including Discord Components V2. Image numbers start at
   one and default to the first image.
3. `segmentationService.ts` fits the source to a canvas with dimensions divisible by 64. Gemini
   locates the target on that canvas and returns normalized bounding boxes. The service validates
   each box, draws padded ellipses and snaps the mask to the latent grid to limit seams. The
   mask and source PNG share the same dimensions. Opaque white marks pixels to replace and
   transparent black marks pixels to keep.
4. `naiImageGeneration.ts` sends the source and mask to the selected model's inpainting variant
   with `action: "infill"`. Full strength replaces the masked pixels. `add_original_image` keeps
   the rest of the source intact. The Discord caption records the inpainting variant and
   generation statistics use the base model.

## Cancellation and external effects

The turn's abort signal reaches both provider requests. Cancellation before dispatch to NovelAI
releases the reservation. After dispatch, cancellation keeps the reservation because the provider
may still finish and charge for the image. Already delivered messages remain visible.

With `NAI_INPAINT_DEBUG=true`, the requester receives a direct message with the region overlay
and the binary mask after segmentation.
