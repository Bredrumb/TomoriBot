---
title: "Bộ nhớ ngắn hạn"
sidebar:
  order: 5
aiGenerated: false
---

TomoriBot đọc các tin nhắn gần đây trong kênh đang hoạt động. Bộ nhớ ngắn hạn (STM) mở rộng điều này bằng cách giữ ngữ cảnh làm việc tạm thời:

- **Ngữ cảnh kênh:** Củng cố chủ đề hoặc tình huống đang diễn ra trong kênh hiện tại.
- **Ngữ cảnh giữa các kênh:** Nhắc lại các cuộc trò chuyện gần đây từ các kênh khác và giữa các máy chủ khi tính năng gợi nhớ giữa các máy chủ được bật.

TomoriBot giữ bộ nhớ ngắn hạn cho các cuộc trò chuyện có bot tham gia. Theo mặc định, thiết lập máy chủ bật tóm tắt tự động sau mỗi 10 phản hồi. Bản tóm tắt chạy ngầm bằng một yêu cầu riêng tới cùng model, nên phản hồi không phải chờ. Yêu cầu bổ sung được tính phí vào cùng API key với phản hồi, kể cả key cá nhân nếu bạn dùng key đó.

Khi trả lời bằng giọng nói, TomoriBot dựa vào lịch sử cuộc gọi gần đây. Các câu trả lời này góp vào bộ nhớ ngắn hạn của kênh thoại để bot có thể nhớ lại trong những cuộc trò chuyện văn bản sau. Bot cập nhật bản tóm tắt từ câu trả lời bằng giọng nói với tần suất bằng một nửa so với câu trả lời bằng văn bản.

Tóm tắt tự động hoạt động khi Tool Use tắt và với model không thể gọi công cụ. Nhà cung cấp phải hỗ trợ tóm tắt cuộc trò chuyện. NovelAI vẫn có thể gợi nhớ bộ nhớ ngắn hạn và dùng các bản tóm tắt bạn chỉnh sửa thủ công.

Bộ nhớ ngắn hạn hết hạn sau một thời gian không hoạt động. Nếu bạn từ chối tham gia trong `/personal config`, tin nhắn của bạn sẽ bị loại khỏi bộ nhớ ngắn hạn.

Bộ nhớ ngắn hạn mới và bộ nhớ mang nội dung từ các kênh khác nằm ngay phía trên bốn lượt người nói mới nhất. Bộ nhớ cũ hơn từ kênh này sẽ ở phía trên cuộc trò chuyện theo cài đặt mặc định. Một độ sâu nông hơn được cấu hình có thể giữ nội dung ở gần tin nhắn mới nhất hơn. Xem [Bên trong prompt](/features/knowledge/inside-the-prompt/) để biết toàn bộ bố cục.

## Ví dụ giữa các kênh

- **Kênh công khai:** Bạn thảo luận về gợi ý album với TomoriBot trong `#music`. Vài phút sau trong `#general`, bạn hỏi bot đã gợi ý album nào. Vì bot đã trả lời trong `#music`, bot sẽ nhớ lại ngữ cảnh đó trong `#general`.
- **Kênh riêng tư:** Theo mặc định, STM từ một kênh riêng tư sẽ chỉ ở lại trong kênh đó. Điều này áp dụng cho các bản tóm tắt, trường bộ nhớ và tin nhắn thô gần đây, bao gồm cả việc gợi nhớ ở một kênh riêng tư khác. Các kênh riêng tư vẫn gợi nhớ STM từ các kênh công khai.

Các kênh giới hạn quyền xem qua quyền Discord sẽ tự động là riêng tư. Luồng riêng tư và luồng trực thuộc kênh riêng tư cũng là riêng tư. Quản trị viên có thể đánh dấu kênh văn bản công khai là riêng tư trong `/config` > `Kênh` > `Quy tắc kênh`.

`Chia sẻ STM kênh riêng tư` trong bảng điều khiển đó ở trạng thái `Bị chặn` theo mặc định. Việc chọn `Được phép` cho phép STM rời khỏi các kênh riêng tư và có thể để lộ cuộc trò chuyện riêng tư ở nơi khác. Thiết lập này không bao giờ bật nhật ký suy nghĩ hoặc công cụ liên kênh nhắm vào các kênh riêng tư. Bạn vẫn cần bật đồng ý gợi nhớ liên máy chủ để gợi nhớ qua các máy chủ, và máy chủ nguồn sẽ kiểm soát việc STM của kênh riêng tư có được phép rời đi hay không.

## Quản lý bộ nhớ ngắn hạn
<!-- anchor: managing-short-term-memory -->

Mở `/memories` > `Ngắn hạn` trong kênh bạn muốn chỉnh sửa. Chọn một persona rồi chọn `Sửa bộ nhớ ngắn hạn` để thêm hoặc sửa bản tóm tắt hay từng trường bộ nhớ. Bạn cũng có thể mở chính trình chỉnh sửa đó từ `/config` > `Persona` > `Bộ nhớ`. Việc chỉnh sửa trong máy chủ yêu cầu quyền Quản lý máy chủ. Bạn có thể tự chỉnh sửa cuộc trò chuyện trong DM của mình.

Danh sách bên dưới trình chỉnh sửa cho phép người quản lý máy chủ xem lại hoặc xóa các mục đang hoạt động trên các kênh.
Quản lý máy chủ có thể thay đổi tần suất cập nhật, đặt chỉ dẫn riêng cho công cụ tóm tắt hoặc tắt tóm tắt tự động trong `/config` > `Hành vi` > `Bộ nhớ nâng cao`.
`/refresh` xóa bộ nhớ của kênh hiện tại.

Dùng `{@userId}` trong bản tóm tắt hoặc danh mục để chèn biệt danh theo persona hiện tại của người đó khi TomoriBot gợi nhớ lại. Xem [Macro prompt](/features/prompt-macros/#refer-to-a-specific-discord-user).
