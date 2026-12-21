---
title: "Hỗ trợ SillyTavern"
head:
  - tag: title
    content: "TomoriBot | Dùng thẻ nhân vật SillyTavern trong Discord"
description: "Nhập thẻ nhân vật và preset prompt SillyTavern vào Discord với TomoriBot. Mang các nhân vật có sẵn vào máy chủ của bạn."
sidebar:
  order: 2
aiGenerated: true
---

TomoriBot có thể nhập các tài nguyên từ [SillyTavern](https://github.com/SillyTavern/SillyTavern): preset Trình quản lý prompt (điều khiển cấu trúc prompt), thẻ nhân vật (định nghĩa nhân vật) và lorebook (Character Book đính kèm hoặc tệp world info độc lập). Nếu bạn chưa từng sử dụng SillyTavern, bạn có thể yên tâm bỏ qua trang này.

## Nhập thẻ nhân vật

Đưa nhân vật SillyTavern hiện có vào Discord bằng `/persona import`, lệnh này sẽ tự động chuyển đổi thẻ. Nếu muốn tạo một persona mới lấy cảm hứng từ nhân vật đó, hãy truyền thẻ vào `/persona generate`.

| Định dạng | Nhận diện qua |
|---|---|
| Thẻ PNG | Siêu dữ liệu `chara` hoặc `char` được nhúng |
| JSON kiểu v2 | `name`, `description`, `first_mes` ở cấp gốc |
| JSON v3 | `spec: "chara_card_v3"` với đối tượng `data` lồng nhau |
| `.charx` (Gói Thẻ nhân vật V3) | Tệp ZIP chứa `card.json`. Biểu tượng, sprite, âm thanh và video đi kèm bị bỏ qua; hãy thêm avatar trong `/config` > Persona > Danh tính & Tính cách và sprite trong `/config` > Persona > Sprite |

| Trường được nhập | Giới hạn mặc định |
|---|---|
| Mỗi trường văn bản | 5.000 ký tự |
| Thuộc tính | 200 |
| Hội thoại mẫu | 100 mỗi bên |
| Từ kích hoạt | 100 |

Để biết cách ánh xạ trường và chuyển đổi, hãy xem [kiến trúc hỗ trợ thẻ](/architecture/integrations/sillytavern/card-support/).

:::tip
Character Book của thẻ sẽ trở thành [lorebook](/features/knowledge/memory/lorebooks/) của persona đó. Các mục đã tắt vẫn sẽ ở trạng thái tắt. Việc nhập lại thẻ sẽ thay thế toàn bộ lorebook của persona, bao gồm cả các mục bạn tự thêm.
:::

## Xuất thẻ nhân vật

Dùng `/persona export` và chọn một `output_format`:

| Định dạng | Mở trong | Bao gồm |
|---|---|---|
| `PNG tương thích SillyTavern` | SillyTavern | Avatar, tính cách, hội thoại mẫu, prompt của persona và lorebook của persona. Không có từ kích hoạt, gợi ý, cài đặt giọng nói hay giới hạn kênh của lorebook |
| `Thẻ TomoriBot`, `JSON thuần` | TomoriBot | Toàn bộ cài đặt persona của TomoriBot |
| `Gói TomoriBot` (ZIP) | TomoriBot | Cài đặt persona cùng sprite, ảnh tham chiếu nhân vật và âm thanh giọng tham chiếu đã được gán |

Thẻ SillyTavern không có lời chào mở đầu, nên hãy thêm một lời chào trong SillyTavern trước khi bắt đầu trò chuyện.

## Preset prompt
<!-- anchor: prompt-presets -->

Preset Trình quản lý prompt SillyTavern kiểm soát thứ tự và bố cục của prompt gửi đến model. Mở `/config` > Plugin > Preset SillyTavern để nhập preset, bật tắt từng node riêng lẻ, chuyển đổi preset đang hoạt động hoặc khôi phục định dạng mặc định.

:::tip
Nhập một preset có tên đã tồn tại sẽ thay thế preset đó, bao gồm các node bạn đã bật hoặc tắt, đồng thời kích hoạt preset mới. Hãy đặt cho mỗi biến thể một tên khác nếu bạn muốn giữ lại cả hai.
:::

### Những gì preset kiểm soát

- Thứ tự prompt và vị trí đặt đánh dấu
- Các node prompt tùy chỉnh
- Các node sau lịch sử và node tiêm sâu
- Trạng thái bật ban đầu cho các node đã nhập

### Những gì preset không thay thế

Một preset định hình bố cục prompt; nó không thay thế các nguồn văn bản điền vào đó:

- Chỉ dẫn hệ thống và các trường persona: `/config` > Hành vi > Hành vi chung, `/config` > Persona > Nâng cao và `/config` > Persona > Danh tính & Tính cách.
- Lịch sử trò chuyện trực tiếp, ngữ cảnh tài liệu được truy xuất và các mục lorebook đã kích hoạt.
- Ngữ cảnh tự động: bộ nhớ máy chủ, dữ liệu emoji và sticker, danh sách người tham gia và bộ nhớ ngắn hạn.

### Cách các khối mặc định ánh xạ

| Khối gốc | Lấy nội dung từ |
|---|---|
| `main` | Prompt tùy chỉnh của kênh, khi được cấu hình |
| `charDescription` | `/config` > Persona > Nâng cao |
| `charPersonality`, `dialogueExamples` | `/config` > Persona > Danh tính & Tính cách |
| `chatHistory` | Lịch sử tin nhắn kênh trực tiếp |
| `worldInfoBefore`, `worldInfoAfter` | Các mục lorebook cho vị trí đặt đó, sau đó là ngữ cảnh tài liệu được truy xuất |

### Quy tắc prompt hệ thống

Preset đã nhập khi đang hoạt động sẽ kiểm soát hoàn toàn prompt hệ thống. Prompt tích hợp của TomoriBot và prompt tùy chỉnh của bạn từ `/config` > Hành vi > Hành vi chung đều không được gửi, và các nút prompt hệ thống ở đó sẽ bị khóa. Prompt tùy chỉnh của bạn sẽ hoạt động trở lại khi bạn tắt preset.

### Macro preset
<!-- anchor: preset-macros -->

Dùng [macro preset](/features/prompt-macros/#sillytavern-preset-macros) để chèn chi tiết persona, tin nhắn người dùng mới nhất hoặc giờ máy chủ vào một node preset.

### Chỉ dẫn có điều kiện
<!-- anchor: conditional-instructions -->

Dùng [điều kiện preset](/features/prompt-macros/#preset-conditionals) để chọn chỉ dẫn dựa trên một giá trị, chẳng hạn persona có mô tả hay không.

### Lưu ý về độ tương thích

- Các node bị tắt trong `prompt_order` vẫn không hoạt động cho đến khi được bật trong `/config` > Plugin > Preset SillyTavern. Các node trống và chỉ có nhận xét không bao giờ được gửi.
- Thứ tự marker là nguyên văn: đặt `chatHistory` trước `dialogueExamples` sẽ đặt lịch sử trò chuyện lên trước. Marker world info định vị lore Luôn bật (Always On); lore được kích hoạt, tài liệu truy xuất, thông tin hiện diện và đồng hồ nằm gần bốn lượt người nói mới nhất. Bộ nhớ ngắn hạn mới hoặc từ kênh khác cũng nằm gần các tin nhắn đó, hoặc gần hơn nếu được cấu hình.
- Nội dung chèn sau lịch sử sẽ hợp nhất vào lịch sử hội thoại hiện có thay vì gửi dưới dạng tin nhắn độc lập.
- Không hỗ trợ xử lý hậu kỳ Regex, các tham số lấy mẫu do preset định nghĩa (nhiệt độ, top-p) và preset phân lớp. Nhập các preset hoàn thành văn bản cũ sẽ bị loại bỏ các khối chỉ dành riêng cho ST.

Trong `/help`, chọn `Plugin`, sau đó là `Preset SillyTavern` để xem hướng dẫn trên Discord. Để biết cách xử lý preset nội bộ, hãy xem [kiến trúc hệ thống preset](/architecture/integrations/sillytavern/preset-system/).
