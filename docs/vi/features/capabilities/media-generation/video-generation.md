---
title: "Tạo video"
sidebar:
  order: 2
---

TomoriBot có thể tạo video ngắn từ mô tả hoặc tạo chuyển động cho hình ảnh. Hãy yêu cầu trong cuộc trò chuyện hoặc dùng `/generate video`. Khi chuyển ảnh thành video, bot dùng ảnh đầu tiên trong tin nhắn được tham chiếu làm khung hình đầu. Model hỗ trợ cũng có thể dùng ảnh đó làm khung hình cuối để tạo vòng lặp.

Khả năng dùng ảnh và tạo vòng lặp tùy thuộc vào model. Việc tạo video có thể mất thời gian; TomoriBot đăng kết quả khi nhà cung cấp hoàn tất. Tùy chọn `nsfw` ẩn video sau spoiler Discord mà không thay đổi bộ lọc nội dung của nhà cung cấp.

:::tip
Video lớn hơn 25 MB không thể đăng. Nếu video vượt giới hạn, hãy thử tạo video ngắn hơn.
:::

## Thiết lập và nhà cung cấp

Chọn model video trong `/config` > `Model` > `Chuyển đổi model` và bật `Tạo video` trong `/config` > `Plugin` > `Công cụ khả dụng`. Google, OpenRouter và Z.ai hỗ trợ tạo video; xem [Nhà cung cấp và model](/features/setup-administration/providers-and-models/#supported-providers). Để tạo video cục bộ, xem [Thiết lập ComfyUI](/self-hosting/local-endpoints/setup-comfyui/).
