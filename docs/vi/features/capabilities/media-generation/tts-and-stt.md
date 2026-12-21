---
title: "Giọng nói: TTS & STT"
sidebar:
  order: 3
---

TomoriBot có thể gửi tin nhắn thoại và phiên âm tệp âm thanh đính kèm. Chuyển văn bản thành giọng nói
(TTS) cho persona một giọng nói. Chuyển giọng nói thành văn bản (STT) biến âm thanh của bạn thành lời để
persona trả lời. Để trò chuyện trực tiếp trong kênh thoại, xem
[Thiết lập trò chuyện thoại](/features/capabilities/voice-chat/setup/).

## Chuyển văn bản thành giọng nói
<!-- anchor: text-to-speech -->

Yêu cầu persona gửi tin nhắn thoại, hoặc dùng `/generate voice-message`. Cô ấy gửi tối đa một tin nhắn
thoại cho mỗi phản hồi.

| Để | Vào |
|---|---|
| Cho phép tin nhắn thoại | `/config` > `Plugin` > `Công cụ khả dụng` > `Tin nhắn thoại và trò chuyện thoại` |
| Đặt giọng cho persona | `/config` > `Persona` > `Giọng nói` |
| Chọn model TTS của máy chủ | `/config` > `Model` > `Chuyển đổi model` > `TTS (Thiết kế giọng đọc)` hoặc `TTS (Sao chép giọng đọc)` |
| Chọn model TTS của riêng bạn | `/personal config` > `Model` > `Chuyển đổi model` |
| Quản lý mẫu giọng | `/config` > `Model` > `Tham số & Giọng đọc TTS` |

:::tip
Dùng `voice_design` hoặc `voice_sample` trong `/generate voice-message` để thử một giọng cho một tin nhắn
mà không thay đổi giọng đã lưu của persona.
:::

### Các loại giọng
<!-- anchor: voice-types -->

| Loại | Tạo từ | Ví dụ |
|---|---|---|
| Thiết kế giọng đọc | Một đoạn mô tả bằng chữ | "giọng ấm áp, nói nhỏ nhẹ" |
| Sao chép giọng đọc | Một bản ghi âm tham chiếu | Một clip rõ ràng của một người nói |

Mỗi loại cần một model tương thích. Khi persona có cả hai, TomoriBot thử bản ghi âm trước. Để ưu tiên
phần mô tả, đặt `Ưu tiên nguồn giọng đọc` thành `Thiết kế giọng đọc` trong `/config` > `Persona` >
`Giọng nói`. Nếu không đọc được bản ghi âm hoặc nhà cung cấp sao chép giọng gặp lỗi, TomoriBot thử phần
mô tả một lần, và nhà cung cấp có thể tính phí cả hai lần thử. Nếu bạn chỉ định rõ nguồn giọng hoặc
model, TomoriBot sẽ bỏ qua lần thử lại này.

Persona đồng bộ có sẵn giọng preset có thể nói ngay khi bạn chọn một model tương thích. Sau khi gán bản
ghi âm của riêng bạn, chọn mẫu tham chiếu preset của nhân vật trong danh sách giọng để chuyển lại. Thẻ
persona xuất ra giữ phần mô tả và lựa chọn ưu tiên nhưng không chứa bản ghi âm.

### Nhà cung cấp
<!-- anchor: tts-providers -->

| Nhà cung cấp | Thiết kế giọng đọc | Sao chép giọng đọc | Chi tiết |
|---|---|---|---|
| Google Gemini, Vertex AI | Có | Không | [Giọng nói và âm thanh](/features/setup-administration/providers-and-models/#voice-and-audio) |
| OpenRouter | Có | Có | [Giọng nói và âm thanh](/features/setup-administration/providers-and-models/#voice-and-audio) |
| ElevenLabs | Không | Có | [ElevenLabs](/features/setup-administration/providers-and-models/#elevenlabs) |
| Engine cục bộ | Một số | Có | [Hướng dẫn chuyển văn bản thành giọng nói](/self-hosting/local-endpoints/text-to-speech/) |

Nếu model cá nhân của bạn gặp lỗi, TomoriBot dùng model của máy chủ khi bật dự phòng máy chủ. Model được
chọn cho một tin nhắn sẽ không bao giờ dự phòng sang model khác.

## Chuyển giọng nói thành văn bản
<!-- anchor: speech-to-text -->

Model phiên âm biến tệp âm thanh đính kèm và tin nhắn thoại thành văn bản mà persona có thể sử dụng.

| Để | Vào |
|---|---|
| Chọn model của máy chủ | `/config` > `Model` > `Chuyển đổi model` > `Chuyển giọng nói thành văn bản` |
| Dừng phiên âm bằng khóa của máy chủ | Chọn `- Không có model` ở vị trí đó |
| Chọn model của riêng bạn | `/personal config` > `Model` > `Chuyển đổi model` > `Chuyển giọng nói thành văn bản` |
| Hiển thị bản chép lời trong trò chuyện | `/config` > `Hành vi` > `Hành vi thông báo` > `Bản chép lời nói` |

| Nhà cung cấp | Model |
|---|---|
| Google Gemini, Vertex AI | Các model phiên âm Gemini |
| OpenRouter | Bất kỳ model phiên âm nào, thêm bằng ID model trong `/providers` |
| ElevenLabs | `scribe_v3` (mặc định), `scribe_v2` |
| Engine cục bộ (chỉ máy chủ) | [Hướng dẫn chuyển giọng nói thành văn bản](/self-hosting/local-endpoints/speech-to-text/) |

Thêm khóa của một nhà cung cấp hosted sẽ chọn model mặc định của nhà cung cấp đó khi chưa có model nào
khác phiên âm. Nhà cung cấp tính phí cho mỗi tin nhắn thoại mà nó phiên âm. Model của riêng bạn dùng khóa
của bạn trước, rồi dùng model của máy chủ nếu bật dự phòng máy chủ. Để phiên âm trong cuộc gọi, xem
[Thiết lập trò chuyện thoại](/features/capabilities/voice-chat/setup/#choose-speech-models).

`Bản chép lời nói` mặc định tắt, và TomoriBot vẫn dùng các bản phiên âm thành công trong hội thoại. Khi
tùy chọn này tắt, bản phiên âm được lưu đệm trong hai giờ. Nếu tin nhắn vẫn còn trong hội thoại gần đây
sau thời gian đó, hoặc sau khi khởi động lại, việc phiên âm có thể bị tính phí lại.
