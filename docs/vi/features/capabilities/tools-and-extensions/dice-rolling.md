---
title: "Tung xúc xắc"
sidebar:
  order: 5
---

Dùng `/roll` khi chơi trò chơi bàn hoặc nhập vai, hay yêu cầu TomoriBot tung xúc xắc trong cuộc trò chuyện. Lệnh hỗ trợ ký hiệu như `3d4`, `d20` và `2d6+3`, bao gồm advantage và disadvantage cho một viên d20.

Tùy chọn `visibility` quyết định ai nhận kết quả:

| Lựa chọn | Hiển thị trong kênh | Ngữ cảnh trò chuyện của bot |
|---|---|---|
| `Công khai` (mặc định) | Mọi người | Không đưa vào |
| `Ẩn` | Chỉ người tung | Không đưa vào |
| `Công khai + Bot` | Mọi người | Đưa vào lịch sử gần đây |

`Công khai + Bot` không bắt đầu phản hồi AI. Người dùng vẫn có thể tự báo cho bot kết quả của một lần tung không chia sẻ.

Người quản lý máy chủ có thể kiểm soát việc TomoriBot tung xúc xắc bằng `Tung xúc xắc` trong `/config` > `Plugin` > `Công cụ khả dụng`. Cài đặt này không ảnh hưởng đến `/roll`. Các lần tung của bot được công khai và đưa vào ngữ cảnh cuộc trò chuyện.
