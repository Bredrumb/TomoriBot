---
title: "Lệnh giới hạn độ tuổi"
sidebar:
  order: 3
---

TomoriBot giữ danh mục lệnh `/nsfw` chỉ dành cho người lớn phía sau cổng giới hạn độ tuổi tích hợp sẵn của Discord, ẩn cho đến khi bạn chọn tham gia. Trang này giải thích cách truy cập và nơi danh mục này hoạt động.

TomoriBot không thêm bộ lọc nội dung vào cuộc trò chuyện, hình ảnh hoặc video được tạo. Nội dung model tạo được tùy thuộc vào nhà cung cấp và model. Việc tạo hình ảnh và video cũng phụ thuộc vào cài đặt tính năng của máy chủ; danh mục `/nsfw` không giới hạn chúng. Những tính năng khác có thể có hạn chế riêng, chẳng hạn [tìm kiếm Danbooru](/features/capabilities/tools-and-extensions/danbooru/).

## Bật các lệnh giới hạn độ tuổi

1. Trong Discord, mở `User Settings` > `Privacy & Safety`.
2. Bật `Allow access to age-restricted commands in apps`. Bạn phải từ 18 tuổi trở lên.
3. Chạy các lệnh giới hạn độ tuổi trong các kênh được đánh dấu `Age-Restricted Channel`. Để đánh dấu một kênh, nhấp chuột phải vào kênh đó, chọn `Edit Channel` và bật `Age-Restricted Channel` (cần có quyền Quản lý kênh).

Nếu lệnh bị hạn chế và kênh không được đánh dấu giới hạn độ tuổi, Discord sẽ không hiển thị hoặc cho phép chạy lệnh.

:::tip
Theo mặc định, `/nsfw` chỉ dành cho người quản lý và chứa các lệnh persona NSFW. `/nsfw persona default` liệt kê các preset NSFW, còn `/nsfw persona import` chấp nhận persona được đánh dấu NSFW; các lệnh `/persona` thông thường ẩn hoặc từ chối chúng.
:::

## Những gì được kiểm soát

- **Cài đặt nội dung NSFW**: `/nsfw jailbreaks` bật tắt các giải pháp xử lý cho các bộ lọc nội dung quá nghiêm ngặt *từ phía nhà cung cấp*. Xem [Tinh chỉnh hành vi](/vi/features/chatting-personality/behavior-tweaking/#uncensored-output).

Nội dung giới hạn độ tuổi chỉ dành cho người dùng trưởng thành, vì vậy hãy sử dụng có trách nhiệm và tuân thủ [Nguyên tắc cộng đồng của Discord](https://discord.com/guidelines). Trong `/help`, chọn `Hành vi`, rồi chọn `Lệnh giới hạn độ tuổi`, để xem hướng dẫn từng bước tương tự trong Discord.
