---
title: "Thiết lập trò chuyện thoại"
sidebar:
  label: "Thiết lập"
  order: 1
aiGenerated: true
---

TomoriBot có thể tham gia kênh thoại của máy chủ, nghe mọi người trong kênh và trả lời bằng
giọng nói của persona chính hoặc một alter. Cuộc gọi ở chế độ Mặc định và Tối giản dùng ba
model. Một model nghe bạn nói, một model viết câu trả lời và một model đọc câu trả lời.
Bạn có thể dùng dịch vụ của nhà cung cấp hoặc chạy từng model trên máy mình.

## Trình diễn trực tiếp
<!-- anchor: live-demo -->

<iframe
  src="https://www.youtube-nocookie.com/embed/aT7w9wrhPQ8"
  title="TomoriBot Voice Chat live demo"
  style="display: block; width: 100%; aspect-ratio: 16/9; border: 0; border-radius: 12px;"
  loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin"
  allow="encrypted-media; picture-in-picture; fullscreen"
  allowfullscreen
></iframe>

[Xem bản trình diễn trên YouTube](https://youtu.be/aT7w9wrhPQ8)

## Thiết lập máy chủ
<!-- anchor: set-up-the-server -->

1. Trong `/providers`, thêm các khóa hoặc endpoint bạn định dùng.
2. Trong `/config` > `Model` > `Chuyển đổi model`, chọn model trả lời, model
   `Chuyển giọng nói thành văn bản` hiểu ngôn ngữ của bạn, và model `TTS (Thiết kế giọng đọc)`
   hoặc `TTS (Sao chép giọng đọc)`.
3. Trong `/config` > `Persona` > `Giọng nói`, lưu giọng cho từng persona bạn muốn gọi.
   Tùy vào model tạo giọng nói, bạn có thể dùng mô tả bằng văn bản, mẫu tham chiếu hoặc tên giọng.
4. Trong `/config` > `Plugin` > `Công cụ khả dụng`, bật `Tin nhắn thoại và trò chuyện thoại`.
5. Cấp cho bot quyền `Xem Kênh`, `Kết nối`, `Nói` và `Gửi tin nhắn` trong kênh thoại.
   Cấp thêm quyền `Quản lý Webhook` nếu bạn muốn có bản chép lời.

Với cuộc gọi ở chế độ Mặc định hoặc Tối giản, người quản lý máy chủ có thể vào
`/config` > `Kênh` > `Tùy chỉnh kênh` để đặt model trả lời, prompt hoặc ghi chú ngữ cảnh
riêng cho từng kênh thoại. Nếu người nói dùng khóa cá nhân để tạo câu trả lời bằng văn bản,
TomoriBot ưu tiên model của họ. Model đặt riêng cho persona cũng được ưu tiên hơn model của kênh.

[Gemini Live](/features/capabilities/voice-chat/gemini-live/) dùng model riêng cho cuộc gọi
một đối một.

## Thiết lập để dùng riêng
<!-- anchor: set-up-for-your-own-use -->

Sau khi thiết lập máy chủ, mỗi thành viên có thể dùng khóa riêng cho phần của mình trong
cuộc gọi. TomoriBot dùng model của bạn khi nghe và trả lời bạn. Những người khác vẫn dùng
cài đặt riêng của họ. Nếu máy chủ yêu cầu thành viên dùng khóa riêng, hãy thiết lập trước khi
tham gia cuộc gọi.

1. Trong `/personal providers`, thêm khóa hoặc endpoint của bạn.
2. Trong `/personal config` > `Model` > `Chuyển đổi model`, chọn model trả lời, model
   `Chuyển giọng nói thành văn bản`, và model `TTS (Thiết kế giọng đọc)` hoặc
   `TTS (Sao chép giọng đọc)`. Mục nào bạn bỏ qua sẽ dùng model của máy chủ, trừ khi máy chủ
   yêu cầu bạn dùng khóa riêng.
3. Trong `/personal config` > `Model` > `Model dự phòng`, dùng mục `Dự phòng bằng model máy chủ`
   để chọn có chuyển sang model của máy chủ khi nhà cung cấp của bạn gặp lỗi hay không.

## Chọn model giọng nói
<!-- anchor: choose-speech-models -->

Google, OpenRouter, ElevenLabs và Vertex AI cung cấp model giọng nói chạy trên dịch vụ của họ.
Xem [Giọng nói: TTS & STT](/features/capabilities/media-generation/tts-and-stt/#text-to-speech)
để biết mỗi nhà cung cấp có những lựa chọn nào.

| Model chuyển giọng nói thành văn bản | Trong cuộc gọi |
|---|---|
| ElevenLabs Scribe v3 và v2, Google Gemini 3.5 Transcribe | Phiên âm trong lúc bạn nói, tính giá realtime cho chủ của khóa đang dùng |
| Endpoint tùy chỉnh tương thích OpenAI hỗ trợ phiên âm realtime thủ công | Phiên âm trong lúc bạn nói |
| Vertex AI, OpenRouter, các endpoint tùy chỉnh khác | Phiên âm từng đoạn sau khi bạn ngừng nói |

Nếu yêu cầu streaming thất bại, TomoriBot phiên âm đoạn đã lưu trong một yêu cầu duy nhất.

Engine cục bộ chạy trên máy bạn và không tính phí theo lượt dùng. Engine hỗ trợ streaming có
thể phát giọng khi câu còn đang được tổng hợp, nên bạn nghe câu trả lời sớm hơn.

### Chuyển văn bản thành giọng nói cục bộ
<!-- anchor: local-text-to-speech -->

| Engine | Sao chép giọng đọc | Thiết kế giọng đọc | Ngôn ngữ | Streaming trong cuộc gọi |
|---|---|---|---|---|
| [Breeze TTS 2](/self-hosting/local-endpoints/text-to-speech/breeze/) | Có | Có | Tiếng Anh, tiếng Quan thoại | Có |
| [ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/) | Có | Không | [Xem tài liệu của dự án](https://github.com/Zyphra/ZONOS3-Mini#readme) | Có |
| [Qwen3-TTS](/self-hosting/local-endpoints/text-to-speech/qwen3tts/) | Có | Có | Đa ngôn ngữ | Chỉ NVIDIA |
| [VoxCPM2](/self-hosting/local-endpoints/text-to-speech/voxcpm2/) | Có | Có | 30 ngôn ngữ | Có |
| [Fish Audio S2 Pro](/self-hosting/local-endpoints/text-to-speech/fishs2/) | Có | Không | Đa ngôn ngữ | Có |
| [CosyVoice 3](/self-hosting/local-endpoints/text-to-speech/cosyvoice3/) | Có | Không | 9 ngôn ngữ | Cần bật riêng |
| [MOSS-TTS](/self-hosting/local-endpoints/text-to-speech/moss/) | Có | Tiếng Anh, tiếng Trung | Đa ngôn ngữ | Không |
| [Chatterbox](/self-hosting/local-endpoints/text-to-speech/chatterbox/) | Có | Không | Tiếng Anh | Không |
| [IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/) (v5 Small, v4.1) | Có | Có | Tiếng Nhật | Không |

Nghe mẫu và đối chiếu tốc độ trong bảng [So sánh các engine TTS](/self-hosting/local-endpoints/text-to-speech/comparison/).

### Chuyển giọng nói thành văn bản cục bộ
<!-- anchor: local-speech-to-text -->

| Engine | Ngôn ngữ | Phiên âm khi bạn đang nói |
|---|---|---|
| [WhisperX](/self-hosting/local-endpoints/speech-to-text/whisperx/) | Đa ngôn ngữ | Có |
| [whisper.cpp](/self-hosting/local-endpoints/speech-to-text/whispercpp/) | Đa ngôn ngữ | Không, đợi bạn ngừng nói |
| [KoboldCPP](/self-hosting/local-endpoints/speech-to-text/koboldcpp/) | Đa ngôn ngữ | Không, đợi bạn ngừng nói |
| [Cohere Transcribe](/self-hosting/local-endpoints/speech-to-text/cohere-transcribe/) | 14 ngôn ngữ | Không, đợi bạn ngừng nói |

Nếu bạn tự chạy bot, [bộ phát hiện lượt nói cục bộ](/self-hosting/local-endpoints/turn-detection/)
giúp bot nhận ra khi bạn nói xong.

Để dùng engine của bạn với bot được lưu trữ sẵn, hãy đăng ký địa chỉ mà bot có thể truy cập
qua HTTPS công khai, chẳng hạn như [Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Bắt đầu cuộc gọi đầu tiên
<!-- anchor: start-your-first-call -->

Vào một kênh thoại và chạy `/voice join`. Để gọi một alter, hãy chọn alter đó trong danh sách
`persona`. TomoriBot khởi động cả ba model và báo cho bạn trong phản hồi riêng tư khi đã sẵn sàng.
Xem [Trò chuyện trong cuộc gọi](/features/capabilities/voice-chat/talking-in-a-call/)
để biết nên làm gì tiếp theo hoặc [Khắc phục sự cố](/features/capabilities/voice-chat/troubleshooting/)
nếu cô ấy không trả lời.
