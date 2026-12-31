---
title: "Công cụ tích hợp"
sidebar:
  order: 0
---

Các công cụ phụ thuộc vào nhà cung cấp và model đang hoạt động có hỗ trợ gọi công cụ hay không. Nhiều công cụ được kiểm soát bởi cờ tính năng (`/config` > Plugin > Công cụ khả dụng), quyền Discord, tính năng của model hoặc API key tùy chọn.

:::tip
Nếu một tính năng có vẻ không khả dụng, hãy hỏi mình lý do. Mình có thể báo cáo các cờ tính năng của máy chủ và liệu model đang hoạt động có hỗ trợ gọi công cụ hay không, qua đó thường chỉ ra cài đặt cần khắc phục.
:::

| Công cụ | Macro prompt | Yêu cầu | Chức năng |
|---|---|---|---|
| Đánh giá tính năng | `{capabilities_tool}` | - | Kiểm tra khả năng trò chuyện, lệnh hoặc cài đặt hiện tại trước khi trả lời. |
| Tạo / cập nhật bộ nhớ dài hạn | `{memory_tool}` / `{memory_update_tool}` | `self_teaching_enabled` | Lưu hoặc thay thế thông tin máy chủ ổn định hoặc tùy chọn của người dùng. |
| Cập nhật bộ nhớ ngắn hạn | `{short_term_memory_tool}` | - | Lưu bộ nhớ làm việc tạm thời cho kênh hoặc mạch truyện hiện tại. |
| Tạo / cập nhật tác vụ | `{task_tool}` / `{task_update_tool}` | `task_management_enabled` | Lên lịch hoặc chỉnh sửa lời nhắc và nhiệm vụ tự thực hiện (xem [Tác vụ đã lên lịch](/features/capabilities/scheduled-tasks/)). |
| Tin nhắn đa kênh | `{cross_channel_tool}` | `cross_channel_messaging_enabled` + người yêu cầu có thể đăng ở đó | Hoạt động trong kênh hoặc chủ đề khác, kèm báo cáo lại tùy chọn. |
| Tạo chủ đề | `{create_thread_tool}` | `thread_creation_enabled` + quyền chủ đề (cả của người yêu cầu, với kênh khác) | Mở một chủ đề công khai và đăng tin nhắn khởi đầu. |
| Đổ xúc xắc | - | `dice_rolling_enabled` | Đổ xúc xắc công khai và sử dụng kết quả trong roleplay. |
| Chọn sticker | `{sticker_tool}` | `sticker_usage_enabled` | Thêm sticker máy chủ phù hợp hoặc biểu cảm tùy chỉnh vào câu trả lời. |
| Quản lý tin nhắn | `{manage_message_tool}` | `manage_message_enabled` | Ghim, chỉnh sửa hoặc xóa các tin nhắn gần đây (ghim cần quyền Quản lý tin nhắn). |
| Chặn / bỏ chặn người dùng | `{block_user_tool}` / `{unblock_user_tool}` | `user_blocking_enabled` | Tắt tiếng/chặn người dùng trong phạm vi persona (không ảnh hưởng đến bộ nhớ). |
| Tương tác với tin nhắn gần đây | `{message_interaction_tool}` | - | Thả cảm xúc hoặc gửi phản hồi ngắn cho tin nhắn gần đây. |
| Xem ảnh đại diện | `{profile_picture_tool}` | model thị giác hoặc `vision_llm` | Kiểm tra ảnh đại diện của người dùng hoặc persona. |
| Đọc tài liệu | `{document_tool}` | - | Trích xuất văn bản từ PDF hoặc tệp văn bản UTF-8: mã nguồn (`.py`/`.ts`/`.rs`/…), `.json`, `.yaml`, `.md`, `.txt` và tệp đính kèm không nhị phân. |
| Tiết lộ siêu dữ liệu tin nhắn | `{message_metadata_tool}` | - | Chú thích các lượt gần đây bằng handle và dấu thời gian để nhắm mục tiêu chính xác. |
| Xử lý video YouTube | `{youtube_tool}` | model hỗ trợ video | Phân tích liên kết YouTube cụ thể theo yêu cầu. |
| Trình xem chuyển động | `{motion_viewer_tool}` | `motion_viewer_enabled` + model chat hỗ trợ ảnh hoặc model thị giác riêng | Kiểm tra một GIF hoặc video đính kèm bằng cách yêu cầu Tomori xem chuyển động. |
| Phân tích hình ảnh | `{image_analysis_tool}` | đã cấu hình `vision_llm` | Ủy thác hiểu hình ảnh cho model thị giác riêng biệt. |
| Tạo hình ảnh / ảnh anime | `{image_generation_tool}` / `{anime_image_generation_tool}` | `imagegen_enabled` + nhà cung cấp phù hợp | Tạo hoặc chỉnh sửa hình ảnh (xem [Tạo phương tiện](/features/capabilities/media-generation/image-generation/)). |
| Tra cứu thẻ Danbooru | `{tag_search_tool}` | `danbooru_enabled` | Chuyển tên nhân vật, biệt danh và thẻ đoán thành thẻ Danbooru chính xác (xem [Tra cứu thẻ Danbooru](/features/capabilities/tools-and-extensions/danbooru/)). |
| Tìm kiếm tranh Danbooru | `{booru_post_search_tool}` | `danbooru_enabled` | Đăng tối đa 4 ảnh Danbooru có sẵn cho 1 hoặc 2 thẻ (xem [Tìm kiếm tranh và đọc bài đăng](/features/capabilities/tools-and-extensions/danbooru/#art-search-and-post-reading)). |
| Đọc bài đăng Danbooru | - | `danbooru_enabled` | Đọc các thẻ đã nhóm của một bài đăng Danbooru từ ID hoặc liên kết. |
| Tạo tin nhắn thoại | `{voice_message_tool}` | Model giọng nói + giọng persona + `voice_message_enabled` | Gửi câu trả lời bằng giọng nói trên Discord. |

### Trình xem chuyển động
<!-- anchor: motion-viewer -->

Đính kèm GIF hoặc video rồi hỏi Tomori về chuyển động. Model có hỗ trợ video gốc vẫn nhận video như bình thường. Nếu không, Trình xem chuyển động sẽ lấy mẫu khung hình video và ghép thành các ảnh lưới. Mỗi ô có dấu thời gian. Mẫu không có âm thanh và có thể bỏ lỡ hành động ngắn diễn ra giữa các khung hình.

Nếu model chat nhận ảnh, model sẽ nhận trực tiếp các mẫu. Với model chỉ nhận văn bản, hãy chọn một model thị giác trong `/config` > `Model` > `Chuyển đổi model`. Tomori gửi các mẫu và dấu thời gian trong một yêu cầu tới model đó rồi chuyển phần mô tả cho model chat. Yêu cầu bổ sung này có thể tính phí từ nhà cung cấp model thị giác. Trình xem chuyển động không khả dụng nếu không có khả năng nhận ảnh hoặc model thị giác.

Nếu có quyền `Quản lý máy chủ`, hãy mở `/config` > `Plugin` > `Trình xem chuyển động` để chỉnh cài đặt lấy mẫu. Bật hoặc tắt công cụ trong `/config` > `Plugin` > `Công cụ khả dụng`.

| Cài đặt | Mặc định | Tác dụng |
|---|---|---|
| Giới hạn tệp đầu vào | Mặc định của máy chủ bot (thường là 25 MB) | Kích thước GIF hoặc video tối đa mà trình xem mở được. Để trống để theo mặc định của máy chủ bot, hoặc nhập kích thước không vượt giới hạn hiển thị. |
| Đầu ra GIF | Khung hình riêng lẻ | Gửi tối đa 10 ảnh tĩnh kèm thời điểm bắt đầu và kết thúc. Chọn lưới để dùng cùng giới hạn số ảnh như video. |
| Độ phân giải lưới | 1280 px | Cạnh dài nhất tối đa của toàn bộ ảnh lưới. |
| Khung hình mỗi lưới | 9 | Số ô tối đa trên một ảnh lưới. Ít ô hơn sẽ chừa nhiều chỗ hơn cho từng ảnh. |
| Số lưới mỗi lượt tải lên | 2 | Giới hạn số ảnh lưới gửi tới model cho mỗi tệp đính kèm. |

Ngân sách mặc định đủ cho tối đa 18 khung hình video. Ở tốc độ 6 Mbps, 25 MB chứa khoảng 35 giây, lấy mẫu khoảng mỗi 1,9 giây. Bản ghi có cùng độ phân giải vẫn có thể có tốc độ bit và thời lượng khác. Nếu clip vượt giới hạn, hãy tải đoạn ngắn hơn hoặc bản có dung lượng nhỏ hơn. Kích thước khung hình quá lớn hoặc giải mã chậm cũng có thể khiến quá trình xử lý dừng lại.

### Khối prompt có điều kiện
<!-- anchor: conditional-prompt-blocks -->

Dùng [macro công cụ](/features/prompt-macros/#tool-macros) để chèn tên hàm vào các hướng dẫn đã lưu. Dùng [khối có điều kiện](/features/prompt-macros/#conditional-prompt-blocks) để chỉ đưa các hướng dẫn đó vào khi công cụ hoặc tính năng khả dụng.
