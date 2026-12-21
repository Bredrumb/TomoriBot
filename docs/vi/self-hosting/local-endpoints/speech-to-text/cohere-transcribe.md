---
title: "Phiên âm bằng Cohere Transcribe"
sidebar:
  order: 4
aiGenerated: true
---

Chạy chuyển giọng nói thành văn bản nhanh cho TomoriBot bằng [Cohere Transcribe 2 Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), một model nhỏ có trọng số mở.

TomoriBot kết nối qua endpoint phiên âm tương thích OpenAI (`POST /v1/audio/transcriptions`) do image vLLM của Cohere cung cấp.

## Yêu cầu

- GPU NVIDIA cùng Docker và NVIDIA Container Toolkit. Image vLLM không có chế độ CPU.
- Nói bằng một trong 14 ngôn ngữ được hỗ trợ: tiếng Ả Rập, tiếng Trung (phổ thông), tiếng Hà Lan, tiếng Anh, tiếng Pháp, tiếng Đức, tiếng Hy Lạp, tiếng Ý, tiếng Nhật, tiếng Hàn, tiếng Ba Lan, tiếng Bồ Đào Nha, tiếng Tây Ban Nha hoặc tiếng Việt.

## Cài đặt

Khởi động máy chủ bằng image vLLM của Cohere:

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

Lần khởi động đầu tiên sẽ tải model. Chạy `docker logs -f cohere-asr` và đợi dòng `Application startup complete`. URL của endpoint là thư mục gốc của máy chủ, chẳng hạn như `http://127.0.0.1:8000`.

`--gpu-memory-utilization` là tỷ lệ bộ nhớ GPU mà vLLM giữ trước. Hãy giảm nó, ví dụ xuống `0.3`, khi cùng GPU đó còn chạy model trò chuyện hoặc TTS của bạn.

## Đăng ký trong TomoriBot

Chạy `/providers`, chọn `Thêm endpoint tùy chỉnh mới`, và sử dụng độ tương thích API phiên âm:

- API Compatibility: `openai-compatible-transcription`
- `endpoint_url`: thư mục gốc máy chủ của bạn

Sau khi lưu kết nối, hãy chọn kết nối đó và dùng menu thả xuống model để thêm `cohere-transcribe-2.0-nano` làm model Transcription. Đặt `Gợi ý ngôn ngữ` thành ngôn ngữ bạn nói, chẳng hạn như `vi` hoặc `en`: model nhận diện ngôn ngữ kém với đoạn âm thanh dưới 4 giây, và phần lớn lượt nói trong trò chuyện thoại đều ngắn như vậy.

Sau đó mở `/config` > `Model` > `Chuyển đổi model` để chọn và kích hoạt endpoint đã đăng ký.

## Sử dụng bản chép lời

Sau khi đăng ký, TomoriBot sẽ phiên âm các tệp đính kèm âm thanh ở chế độ nền và thêm văn bản vào ngữ cảnh trò chuyện. Chỉ dùng `/config` > `Hành vi` > `Hành vi thông báo` nếu bạn cũng muốn bản chép lời được đăng rõ ràng trong cuộc trò chuyện.
