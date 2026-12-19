---
title: "Breeze TTS 2 (C++)"
---

[Breeze-TTS-2.cpp](https://github.com/HoppouAI/Breeze-TTS-2.cpp) sao chép và thiết kế giọng đọc bằng tiếng Anh và tiếng Quan Thoại. Bạn có thể thêm các âm thanh như tiếng cười vào trong kịch bản hoặc mô tả cách diễn đạt riêng. [Giấy phép của model](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE) áp dụng cho mục đích nghiên cứu và self-hosting phi thương mại.

## Khởi động máy chủ
<!-- anchor: start-the-server -->

1. Tải bản dựng Vulkan cho Windows hoặc Linux từ [trang phát hành](https://github.com/HoppouAI/Breeze-TTS-2.cpp/releases). Giải nén và mở thư mục chứa `breeze-server`.
2. Tải `breeze-tts-2-q4_k.gguf` từ [các tệp GGUF](https://huggingface.co/HoppouAI/Breeze-TTS-2.cpp/tree/main) vào cùng thư mục đó. Hướng dẫn từ nhà phát triển ước tính cần khoảng 3 GB VRAM cho Q4_K và khoảng 4 GB cho Q8_0.
3. Khởi động máy chủ trong thư mục đó.

```powershell
.\breeze-server.exe breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

```sh
./breeze-server breeze-tts-2-q4_k.gguf --port 8137 --ws-port -1
```

Máy chủ dựng sẵn sử dụng Vulkan trên các GPU NVIDIA, AMD và Intel được hỗ trợ. Thêm `--cpu` để buộc suy luận bằng CPU. Nếu TomoriBot chạy trên cùng máy trong môi trường phát triển, hãy thêm `127.0.0.1:8137` vào `ALLOW_PRIVATE_NETWORK` và đăng ký `http://127.0.0.1:8137`.

Đối với bot từ xa, hãy đặt Breeze phía sau một reverse proxy có xác thực. Bản thân máy chủ này không có cơ chế xác thực hay giới hạn tần suất. Chuyển tiếp `GET /health` và `POST /v1/audio/speech`. Nếu bạn dùng [cấu hình TTS của Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/), hãy đổi đường dẫn TTS thành `^/(health|v1/audio/speech)$` cho Breeze. Dùng URL gốc của proxy và nhập token xác thực nếu proxy yêu cầu.

## Đăng ký Breeze

1. Trong `/providers` hoặc `/personal providers`, chọn `+ Thêm endpoint tùy chỉnh mới`. Nhập URL gốc của máy chủ và chọn `Breeze TTS 2 (C++)` ở mục `Độ tương thích API`.
2. Trên kết nối đó, thêm một model `Giọng nói`. Để `Chế độ nguồn giọng đọc` ở `Tự động` để dùng cả sao chép giọng đọc và thiết kế giọng đọc, hoặc chọn một chế độ riêng để dành chế độ còn lại cho engine khác.

Đối với đăng ký cấp máy chủ, việc thêm model giọng nói sẽ kích hoạt các chế độ mà nó hỗ trợ. Chuyển đổi engine trong `/config` > `Model` > `Chuyển đổi model`. Gán mẫu giọng hoặc mô tả giọng đọc trong `Persona` > `Giọng nói` để bật phản hồi giọng nói tự động.

Để dùng trong cuộc gọi, gán mẫu hoặc mô tả giọng cho persona chính rồi làm theo [hướng dẫn thiết lập cuộc gọi](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). Breeze phát âm thanh ngay trong lúc tổng hợp ở chế độ Mặc định và Tối giản.

Đối với đăng ký cá nhân, hãy chọn endpoint ở tùy chọn `model` của `/generate voice-message` và cung cấp `voice_sample` hoặc `voice_design` trong cùng lần gọi lệnh. Các tư liệu giọng nói của persona được lưu trên máy chủ vẫn gắn với đích giọng nói đã cấu hình của máy chủ.

## Sao chép giọng đọc và chỉ dẫn diễn đạt

Breeze cần một đoạn âm thanh tham chiếu sạch cùng bản chép lời chính xác của đoạn đó. Hãy nhập bản chép lời khi bạn thêm mẫu vào thư viện máy chủ hoặc khi biểu mẫu `/generate voice-message` mở ra cho đoạn âm thanh tải lên.

Nếu mẫu đã lưu không có bản chép lời, TomoriBot sẽ dùng nguồn giọng nói khả dụng tiếp theo của persona. Khi Breeze bận, TomoriBot thử lại hai lần trong cuộc gọi và thử lại trong tối đa khoảng 16 giây với tin nhắn thoại.

Dùng `[laugh]`, `[sigh]`, `[cough]` hoặc `[clears throat]` trong kịch bản tiếng Anh. Với tiếng Quan Thoại, dùng `[笑]`, `[叹气]`, `[咳嗽]` hoặc `[清嗓子]`. Để chỉ dẫn diễn đạt cho toàn bộ câu thoại, hãy dùng `Chỉ dẫn diễn đạt (Tùy chọn)`. Ví dụ, nhập `Whisper the whole sentence softly` vào đó và chỉ đặt phần lời thoại vào kịch bản.
