---
title: "ZONOS3-Mini"
---

ZONOS3-Mini nói bằng giọng của bản ghi tham chiếu.

## Kết nối máy chủ

1. Khởi động máy chủ ZONOS3-Mini theo [hướng dẫn thiết lập của dự án](https://github.com/Zyphra/ZONOS3-Mini#readme). Địa chỉ mặc định trên cùng máy là `http://127.0.0.1:1919`.
2. Trong `/providers`, thêm endpoint giọng nói tùy chỉnh với API compatibility `openai-compatible-tts`. Nhập URL gốc của máy chủ và token nếu bật xác thực. Với bot phát triển dùng loopback, thêm host và cổng vào `ALLOW_PRIVATE_NETWORK`. Trong Docker, dùng địa chỉ mà container bot có thể truy cập.
3. Thêm model giọng nói. Bạn có thể đặt tên cho Discord hoặc để trống ID. Khi lưu kết nối, TomoriBot đọc ID model từ `GET /v1/models` và kiểm tra hỗ trợ tải giọng lên tại `GET /v2/capabilities`. Để nhận diện endpoint đã có, hãy chỉnh sửa và lưu lại kết nối trong `/providers`. Trong `/config` > `Model` > `Chuyển đổi model`, chọn model cho `TTS (Sao chép giọng đọc)`.
4. Trong `/config` > `Persona` > `Giọng nói`, chọn persona và mẫu tham chiếu, hoặc dùng `+ Thêm mẫu giọng` để tải lên bản ghi rõ giọng của một người. Nếu cũng thiết lập Thiết kế giọng đọc, hãy chọn `Sao chép giọng đọc` làm nguồn ưu tiên để dùng bản ghi.

## Thử giọng

Dùng `/generate voice-message` với mẫu đã lưu của persona. TomoriBot gửi clip đến Zonos trong lần dùng đầu và lưu ID giọng cho mẫu và endpoint đó. Các tin nhắn sau dùng lại ID này. Clip đính kèm một lần vào lệnh chỉ áp dụng cho tin nhắn đó.
