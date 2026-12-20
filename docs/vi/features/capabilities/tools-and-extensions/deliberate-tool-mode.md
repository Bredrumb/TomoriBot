---
title: "Chế độ công cụ có chủ ý"
sidebar:
  order: 4
---

Chế độ công cụ có chủ ý là tính năng thử nghiệm. Chế độ này chỉ hiển thị công cụ tác vụ cho model khi tin nhắn có vẻ cần đến chúng. Điều này làm prompt ngắn hơn và có thể giúp model cục bộ hoặc nhỏ hơn phản hồi nhanh hơn. Model vẫn quyết định có dùng công cụ khả dụng hay không.

## Cách từ kích hoạt hoạt động

TomoriBot dùng từ khóa và biểu thức chính quy để khớp các yêu cầu phổ biến như tìm kiếm web, đặt lời nhắc và tạo hình ảnh. Đây là cách khớp nỗ lực tối đa: một cách diễn đạt lạ có thể không làm công cụ phù hợp khả dụng. Các yêu cầu tiếp theo được nhận diện như "làm lại" có thể dùng lại yêu cầu công cụ gần đây.

Ví dụ, các tin nhắn sau có thể làm công cụ tương ứng khả dụng:

```text
Search the web for local events.     → web search
Generate an image of a red panda.   → image generation
Do that again, but with a hat.      → a recent tool follow-up
```

Các mẫu tìm cách diễn đạt thay vì hiểu yêu cầu. Ví dụ, yêu cầu hình ảnh có thể khớp mẫu tìm một hành động theo sau bởi từ liên quan đến hình ảnh:

```regex
\b(generate|create|make|draw)\b.*\b(image|picture|photo|pic|img)\b
```

Bot cũng kiểm tra tệp đính kèm và liên kết trong tin nhắn kích hoạt hoặc tin nhắn được trả lời. Phương tiện ở nơi khác trong cuộc trò chuyện không kích hoạt công cụ đọc tương ứng. Từ kích hoạt của mọi ngôn ngữ được hỗ trợ đều được kiểm tra bất kể cài đặt ngôn ngữ của bạn.

Công cụ chọn sticker vẫn có thể khả dụng cho phản hồi tự phát và bộ nhớ ngắn hạn có thể cập nhật mà không cần yêu cầu. Các quyền và hạn chế thông thường vẫn được áp dụng.

## Cài đặt

Người quản lý máy chủ có thể bật chế độ và thêm từ kích hoạt công cụ tùy chỉnh trong `/config` > `Hành vi` > `Hành vi thử nghiệm`. Người dùng có thể tùy chỉnh chế độ cho mình trong `/personal config`.

Để bot có thể tự chọn kỹ năng, hãy mở `/skills manage`, chọn kỹ năng rồi điền mục `Khi nào nên dùng` trong `Sửa kỹ năng`. Trong Chế độ công cụ có chủ ý, bạn có thể nhắn "Chạy kỹ năng Kể mình nghe với" hoặc thêm cụm từ kích hoạt như "kể mình nghe với" cho `Kỹ năng của máy chủ`. Bạn cũng có thể chọn trực tiếp một kỹ năng bằng `/skill` mà không cần đặt từ kích hoạt.

:::tip
Nếu cụm từ thường dùng không kích hoạt công cụ, hãy thêm cụm từ đó làm từ kích hoạt tùy chỉnh. Dấu `*` ở cuối cụm từ khớp các từ bắt đầu bằng cụm đó: `remind*` khớp cả `reminder` và `reminding`. Từ kích hoạt tùy chỉnh cũng có thể dùng biểu thức chính quy.
:::

Nếu đã cấu hình kênh nhật ký, các lệnh gọi công cụ thành công sẽ ghi từ kích hoạt đã làm công cụ khả dụng.
