---
title: "ZONOS3-Mini"
---

ZONOS3-Mini nói bằng giọng của bản ghi tham chiếu. TomoriBot có thể dùng cùng mẫu persona cho tin nhắn thoại và cuộc gọi Mặc định hoặc Tối giản. Gemini Live dùng preset giọng riêng.

## Kết nối máy chủ

1. Khởi động máy chủ ZONOS3-Mini theo [hướng dẫn thiết lập của dự án](https://github.com/Zyphra/ZONOS3-Mini#readme). Địa chỉ mặc định trên cùng máy là `http://127.0.0.1:1919`.
2. Trong `/providers`, thêm endpoint giọng nói tùy chỉnh với API compatibility `openai-compatible-tts`. Nhập URL gốc của máy chủ và token nếu bật xác thực. Với bot phát triển dùng loopback, thêm host và cổng vào `ALLOW_PRIVATE_NETWORK`. Trong Docker, dùng địa chỉ mà container bot có thể truy cập.
3. Thêm model giọng nói. Bạn có thể đặt tên cho Discord hoặc để trống ID. Khi lưu kết nối, TomoriBot đọc ID model từ `GET /v1/models` và kiểm tra hỗ trợ tải giọng lên tại `GET /v2/capabilities`. Để nhận diện endpoint đã có, hãy chỉnh sửa và lưu lại kết nối trong `/providers`. Trong `/config` > `Model` > `Chuyển đổi model`, chọn model cho `TTS (Sao chép giọng đọc)`.
4. Trong `/config` > `Persona` > `Giọng nói`, chọn persona và mẫu tham chiếu, hoặc dùng `+ Thêm mẫu giọng` để tải lên bản ghi rõ giọng của một người. Nếu cũng thiết lập Thiết kế giọng đọc, hãy chọn `Sao chép giọng đọc` làm nguồn ưu tiên để dùng bản ghi.

## Thử giọng

Dùng `/generate voice-message` với mẫu đã lưu của persona. TomoriBot gửi clip đến Zonos trong lần dùng đầu và lưu ID giọng cho mẫu và endpoint đó. Các tin nhắn và cuộc gọi sau dùng lại ID này. Clip đính kèm một lần vào lệnh chỉ áp dụng cho tin nhắn đó.

Để gọi, gán mẫu cho persona chính và làm theo [hướng dẫn trò chuyện thoại](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). Cuộc gọi đầu có thể lâu hơn vì Zonos xử lý clip khi khởi động nóng. Cuộc gọi stream âm thanh PCM, còn tin nhắn yêu cầu WAV.

Nếu máy chủ công bố hỗ trợ điều khiển tâm trạng tại `GET /v2/controls`, persona có thể chọn tâm trạng cho mỗi câu trả lời. Để tự thử, mở `/generate voice-message`, dùng cùng kịch bản hai lần và nhập `calm` rồi `excited` vào `Chỉ dẫn diễn đạt (Tùy chọn)`. Các lựa chọn khác là `happy`, `sad` và `angry`. Để trống trường để nghe giọng không điều chỉnh. Sau khi đổi bộ điều khiển của máy chủ, hãy lưu lại kết nối trong `/providers`.

Clip tham chiếu đã lưu được ưu tiên hơn ID giọng nhập ở phiên bản cũ. Persona chỉ có giọng tích hợp cũ vẫn có thể dùng giọng đó. Nếu Zonos mất clip đã đăng ký sau khi khởi động lại, TomoriBot sẽ đăng ký lại trong yêu cầu tiếp theo.

Nếu tổng hợp hoạt động với giọng tích hợp nhưng thất bại với mẫu, hãy kiểm tra reverse proxy cho phép `POST /v2/speakers` và chuyển tiếp `X-TTS-Session-ID` cho cả đăng ký và `POST /v1/audio/speech`. Xem [Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md).
