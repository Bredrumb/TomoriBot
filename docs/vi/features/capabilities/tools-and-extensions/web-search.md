---
title: "Tìm kiếm web và đọc URL"
sidebar:
  order: 2
---

TomoriBot thử các công cụ tìm kiếm theo thứ tự sau và dùng kết quả thành công đầu tiên. Bot bỏ qua công cụ không khả dụng hoặc không hỗ trợ loại tìm kiếm được yêu cầu, và thử công cụ tiếp theo nếu tìm kiếm thất bại.

| Thứ tự | Công cụ tìm kiếm | Khả dụng và phạm vi |
|---|---|---|
| 1 | Brave | Cần Brave API key cấu hình trong `/providers`. Hỗ trợ tìm văn bản, hình ảnh, video và tin tức. |
| 2 | SearXNG | Máy chủ self-hosting tùy chọn. Hỗ trợ các loại trên cùng bài báo, mã nguồn, tệp và nhạc. |
| 3 | OpenRouter Search | Khả dụng trong các lượt OpenRouter có thông tin xác thực đã lưu. Hỗ trợ tìm văn bản, tin tức, bài báo và mã nguồn. Tìm kiếm dùng credit OpenRouter, kể cả với model trò chuyện miễn phí. |
| 4 | DuckDuckGo | Không cần API key; chỉ tìm văn bản. Giới hạn tốc độ hoặc kiểm tra bot vẫn có thể khiến tìm kiếm thất bại. |

Ví dụ, nếu Brave không khả dụng hoặc thất bại, TomoriBot thử SearXNG, rồi OpenRouter và DuckDuckGo khi chúng hỗ trợ loại tìm kiếm đó. Tìm hình ảnh và video không thể dự phòng sang DuckDuckGo.

:::tip
Đặt giới hạn sử dụng trên bảng điều khiển Brave để kiểm soát chi phí tìm kiếm.
:::

SearXNG và Crawl4AI là các máy chủ self-hosting tùy chọn; Crawl4AI bổ sung khả năng tải trang được kết xuất bằng trình duyệt. Xem [Self-hosting](/self-hosting/).
