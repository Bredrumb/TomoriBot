---
title: "ZONOS3-Mini"
---

ZONOS3-Mini nói bằng giọng của bản ghi tham chiếu. TomoriBot có thể dùng cùng mẫu persona cho tin nhắn thoại và cuộc gọi Mặc định hoặc Tối giản. Gemini Live dùng preset giọng riêng.

## Kết nối máy chủ

1. Khởi động máy chủ ZONOS3-Mini theo [hướng dẫn thiết lập của dự án](https://github.com/Zyphra/ZONOS3-Mini#readme). Địa chỉ mặc định trên cùng máy là `http://127.0.0.1:1919`.
2. Trong `/providers`, thêm endpoint giọng nói tùy chỉnh và chọn `TTS tương thích OpenAI` trong `Độ tương thích API` (`openai-compatible-tts`). Nhập URL gốc của máy chủ và token nếu bật xác thực. Với bot phát triển dùng loopback, thêm host và cổng vào `ALLOW_PRIVATE_NETWORK`. Trong Docker, dùng địa chỉ mà container bot có thể truy cập.
3. Thêm model giọng nói. Bạn có thể đặt tên cho Discord hoặc để trống ID. Khi lưu kết nối, TomoriBot đọc ID model từ `GET /v1/models` và kiểm tra xem máy chủ hỗ trợ tải giọng lên hay có dịch vụ mã hóa mẫu tham chiếu tùy chọn. Để nhận diện endpoint đã có, hãy chỉnh sửa và lưu lại kết nối trong `/providers`. Trong `/config` > `Model` > `Chuyển đổi model`, chọn model cho `TTS (Sao chép giọng đọc)`.
4. Trong `/config` > `Persona` > `Giọng nói`, chọn persona và mẫu tham chiếu, hoặc dùng `+ Thêm mẫu giọng` để tải lên bản ghi rõ giọng của một người. Nếu cũng thiết lập Thiết kế giọng đọc, hãy chọn `Sao chép giọng đọc` làm nguồn ưu tiên để dùng bản ghi.

## Thử giọng

Dùng `/generate voice-message` với mẫu đã lưu của persona. Với máy chủ Zonos mặc định, TomoriBot gửi mẫu trong lần dùng đầu và lưu ID giọng cho các tin nhắn và cuộc gọi sau. Nếu đã cài dịch vụ hỗ trợ mã hóa, TomoriBot lưu giọng đã mã hóa. Mẫu đính kèm trực tiếp vào lệnh chỉ áp dụng cho tin nhắn đó.

Để gọi, gán mẫu cho persona chính và làm theo [hướng dẫn trò chuyện thoại](/features/capabilities/media-generation/tts-and-stt/#talk-in-a-voice-channel). Cuộc gọi đầu có thể lâu hơn vì Zonos xử lý clip khi khởi động nóng. Cuộc gọi stream âm thanh PCM, còn tin nhắn yêu cầu WAV.

## Mã hóa đầy đủ mẫu giọng tham chiếu

Nếu những câu ngắn nghe không rõ khi dùng mẫu đã tải lên, hãy bật mã hóa mẫu tham chiếu trên máy chạy Zonos. Dịch vụ hỗ trợ tùy chọn của TomoriBot dùng `zac-encoder-cli`, `zac-encoder.gguf` và `ssl-teacher.gguf` để mã hóa tối đa 60 giây đầu của mẫu đã lưu. TomoriBot lưu mã cùng mẫu cho kết nối đó. Cuộc gọi và tin nhắn thoại có thể dùng lại giọng sau khi Zonos khởi động lại.

1. Dùng image Zonos có `zac-encoder-cli`. Từ thư mục mã nguồn TomoriBot, dùng image đó để build dịch vụ hỗ trợ.

   ```sh
   docker build --build-arg ZONOS_IMAGE=tomori-zonos3-mini:cuda -t zonos-reference-helper servers/tts/zonos
   ```

2. Trong shell, đặt `ZONOS_HELPER_TOKEN` thành bearer token bạn dùng cho kết nối giọng nói. Gắn thư mục chứa hai tệp encoder và khởi động dịch vụ.

   ```sh
   docker run -d --name zonos-reference-helper --gpus all -p 127.0.0.1:1920:1920 \
     -e ZONOS_HELPER_TOKEN -v "/absolute/path/to/encoder:/encoder:ro" zonos-reference-helper --device gpu
   ```

   Để mã hóa bằng CPU, build từ image CPU, bỏ `--gpus all` và truyền `--device cpu`. Nếu cài Zonos trực tiếp, thêm `zac-encoder-cli` vào `PATH` rồi chạy `python3 servers/tts/zonos/reference_helper.py --encoder-dir /absolute/path/to/encoder --device cpu`.

3. Trên tên miền của dịch vụ giọng nói, chuyển `/tomori/zonos/v1` và các đường dẫn con đến dịch vụ hỗ trợ ở cổng 1920. Giữ các đường dẫn Zonos hiện có ở cổng 1919 và chuyển tiếp bearer token cho dịch vụ hỗ trợ. Nếu URL gốc là `https://tts.example.com/speech`, chuyển `https://tts.example.com/speech/tomori/zonos/v1` và các đường dẫn con đến dịch vụ hỗ trợ. Bỏ tiền tố `speech` trước khi chuyển tiếp. Nếu dùng Cloudflare Tunnel, đặt quy tắc đường dẫn của dịch vụ hỗ trợ trước quy tắc chung cho giọng nói. Giữ xác thực cho cả hai.

4. Trong `/providers`, chỉnh sửa và lưu lại kết nối cùng token. Dùng `/voice join` hoặc tạo tin nhắn thoại với một mẫu đã lưu. Lần đầu sử dụng, TomoriBot tải tệp WAV lên rồi kiểm tra định kỳ xem dịch vụ đã xử lý xong chưa. Trong cuộc gọi, bot hiển thị thông báo chuẩn bị. Dịch vụ xử lý từng mẫu một. Nếu đang xử lý giọng khác, hãy thử lại khi giọng đó sẵn sàng.

Mã lưu cục bộ nằm trong `data/voice-samples/` cùng tệp WAV. Khi dùng S3 hoặc GCS, cấp cho bot quyền đọc, ghi, liệt kê và xóa đối tượng dưới tiền tố lưu mẫu giọng. Khi xóa mẫu, bot cũng xóa mã đã lưu. Tệp đính kèm dùng một lần vẫn được tải lên theo quy trình thông thường của Zonos.

## Chỉ dẫn diễn đạt

Nếu máy chủ công bố hỗ trợ điều khiển tâm trạng tại `GET /v2/controls`, persona có thể chọn tâm trạng cho mỗi câu trả lời. Để tự thử, mở `/generate voice-message`, dùng cùng kịch bản hai lần và nhập `calm` rồi `excited` vào `Chỉ dẫn diễn đạt (Tùy chọn)`. Các lựa chọn khác là `happy`, `sad` và `angry`. Để trống trường để nghe giọng không điều chỉnh. Sau khi đổi bộ điều khiển của máy chủ, hãy lưu lại kết nối trong `/providers`.

Clip tham chiếu đã lưu được ưu tiên hơn ID giọng nhập ở phiên bản cũ. Persona chỉ có giọng tích hợp cũ vẫn có thể dùng giọng đó. Nếu Zonos mất clip đã đăng ký sau khi khởi động lại, TomoriBot sẽ đăng ký lại trong yêu cầu tiếp theo.

Nếu tổng hợp hoạt động với giọng tích hợp nhưng thất bại với mẫu, hãy kiểm tra reverse proxy cho phép `POST /v2/speakers` và chuyển tiếp `X-TTS-Session-ID` cho cả đăng ký và `POST /v1/audio/speech`. Xem [Zonos HTTP API](https://github.com/Zyphra/ZONOS3-Mini/blob/main/docs/api.md).
