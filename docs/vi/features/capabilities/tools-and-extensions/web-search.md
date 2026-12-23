---
title: "Tìm kiếm web và đọc URL"
sidebar:
  order: 2
---

TomoriBot thử các công cụ tìm kiếm theo thứ tự sau và dùng kết quả thành công đầu tiên. Bot bỏ qua công cụ không khả dụng hoặc không hỗ trợ loại tìm kiếm được yêu cầu, và thử công cụ tiếp theo nếu tìm kiếm thất bại.

| Thứ tự | Công cụ tìm kiếm | Khả dụng và phạm vi |
|---|---|---|
| 1 | Brave | Dùng Brave API key trong `/providers`. Nếu không có, bot dùng key do người vận hành bot thiết lập. Hỗ trợ tìm văn bản, hình ảnh, video và tin tức. |
| 2 | SearXNG | Máy chủ self-hosting tùy chọn. Hỗ trợ các loại trên cùng bài báo, mã nguồn, tệp và nhạc. |
| 3 | OpenRouter Search | Khả dụng trong các lượt OpenRouter có thông tin xác thực đã lưu. Hỗ trợ tìm văn bản, tin tức, bài báo và mã nguồn. Tìm kiếm dùng credit OpenRouter, kể cả với model trò chuyện miễn phí. OpenRouter thực hiện các lượt tìm kiếm này qua Exa, và Exa lưu giữ truy vấn theo [chính sách riêng của họ](https://exa.ai/privacy-policy). |

Ví dụ, nếu Brave không khả dụng hoặc thất bại, TomoriBot thử SearXNG, rồi đến OpenRouter nếu dịch vụ này hỗ trợ loại tìm kiếm đó. Nếu chưa thiết lập công cụ nào trong ba công cụ trên, bot chỉ có thể tìm kiếm qua một MCP tìm kiếm.

:::tip
Đặt giới hạn sử dụng trên bảng điều khiển Brave để kiểm soát chi phí tìm kiếm.
:::

SearXNG và Crawl4AI là các máy chủ self-hosting tùy chọn; Crawl4AI bổ sung khả năng tải trang được kết xuất bằng trình duyệt. Xem [Self-hosting](/self-hosting/).

### Dùng nhà cung cấp tìm kiếm khác

Bạn có thể kết nối một nhà cung cấp có MCP tìm kiếm. Hãy thêm URL máy chủ của họ theo hướng dẫn ở trang [Máy chủ MCP](/features/capabilities/tools-and-extensions/mcp-servers/).

| Nhà cung cấp | URL máy chủ | Điều kiện truy cập |
|---|---|---|
| Exa | `https://mcp.exa.ai/mcp` | Không cần API key, miễn phí trong giới hạn tần suất |

`Loại máy chủ` bạn chọn quyết định cách MCP đó phối hợp với các công cụ tìm kiếm ở trên:

- `Tìm kiếm web` thay thế mọi loại tìm kiếm tích hợp sẵn, kể cả hình ảnh, video và tin tức. Mỗi lúc chỉ bật được một MCP loại này. [Khi MCP gặp lỗi](/features/capabilities/tools-and-extensions/mcp-servers/#when-a-search-mcp-fails), bot chuyển sang các công cụ ở trên, nên truy vấn vẫn có thể được gửi tới Brave.
- `Mục đích chung` giữ lại tìm kiếm tích hợp sẵn, và persona tự chọn dùng bên nào.

Những lượt tìm kiếm này có thể tốn nhiều token hơn hẳn, vì persona đọc toàn bộ kết quả từ MCP. Khi thử nghiệm, mỗi lượt tìm kiếm qua Exa trả về khoảng 27.000 ký tự.
