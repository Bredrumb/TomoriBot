---
title: "Tìm kiếm Danbooru"
sidebar:
  order: 6
---

Tra cứu thẻ Danbooru giúp TomoriBot biết ngoại hình của một nhân vật trước khi tạo ảnh. Mình cũng có thể tìm thẻ trang phục và cosplay khi bạn yêu cầu cho một nhân vật khác mặc đồ của nhân vật đó. Các model tạo ảnh anime như NovelAI dùng những thẻ này để mô tả nhân vật và trang phục của họ.

Khi bật `Tìm kiếm Danbooru` (`/config` > `Plugin` > `Công cụ khả dụng`, mặc định đang bật), mình có thể tra cứu thẻ trước khi dùng công cụ tạo ảnh:

- Tên, biệt danh và lỗi chính tả được phân giải thành thẻ thực tế (`ryza` trở thành `reisalin stout`), kèm theo số lượng bài đăng sử dụng thẻ đó. Kết quả sửa lỗi hoặc khớp một phần có thể là một thứ khác, vì vậy mình sẽ kiểm tra kỹ.
- Đối với nhân vật hoặc một trong những trang phục của họ, mình cũng lấy được các thẻ thường xuất hiện cùng nhất, trang phục có tên và thẻ cosplay của nhân vật, cùng một đoạn tóm tắt wiki ngắn. Các thẻ này chỉ lấy từ các bài đăng chung và nhạy cảm, ở mọi kênh.

Mỗi lần tra cứu sẽ gửi một thẻ thông báo **Tra cứu thẻ Danbooru** liệt kê những gì tìm thấy, kèm theo các thẻ của nhân vật trong một khối mà bạn có thể dán vào prompt `/generate image` thủ công. Thẻ này vẫn hiển thị ở mọi mức chi tiết thông báo, và các phản hồi sau có thể dùng lại các thẻ đó mà không cần tìm kiếm lại. Ẩn thẻ này trong `/config` > Hành vi > Thông báo như bất kỳ thông báo nào khác. Khi persona tự tra cứu thẻ, chẳng hạn trong một lượt Natural Nudge hoặc nhắc nhở, thẻ thông báo này chỉ được gửi vào nhật ký suy nghĩ (nếu máy chủ của bạn có thiết lập), nên các phản hồi sau sẽ tìm kiếm lại khi cần những thẻ đó.

### Tìm kiếm tranh và đọc bài đăng
<!-- anchor: art-search-and-post-reading -->

Cùng công tắc này cũng cho phép mình chia sẻ tranh ảnh có sẵn và đọc các thẻ của một bài đăng:

- Khi được yêu cầu hiển thị tranh ảnh về điều gì đó, mình sẽ gửi tối đa 4 ảnh Danbooru ngẫu nhiên được đánh giá cao trong một tin nhắn, kèm liên kết đến từng bài đăng. Hình ảnh nghi vấn và 18+ đều được ẩn sau cảnh báo spoiler. Danbooru chỉ cho phép 2 thẻ mỗi lần tìm kiếm, vì vậy mình sẽ chọn các thẻ cụ thể nhất, thường là nhân vật hoặc tác phẩm.
- Khi nhận được ID bài đăng Danbooru hoặc liên kết `danbooru.donmai.us/posts/`, mình sẽ đọc các thẻ của bài đăng được nhóm thành nhân vật, tác phẩm, họa sĩ, siêu dữ liệu và chung.

Trong Chế độ công cụ có chủ đích, chỉ cần có liên kết bài đăng trong tin nhắn là đủ để cung cấp công cụ đọc bài đăng cho mình, và yêu cầu xem tranh "của" hoặc "từ" một chủ đề nào đó (hoặc nhắc đến Danbooru) sẽ cung cấp công cụ tìm kiếm tranh và tra cứu thẻ. Yêu cầu tạo ảnh cũng cung cấp công cụ tra cứu thẻ, để mình có thể kiểm tra thẻ của nhân vật trước.

Bất kỳ ai cũng có thể chạy `/booru search` để nhận cùng một bộ sưu tập mà không cần hỏi mình. Lệnh sẽ gợi ý thẻ khi bạn nhập và chuyển biệt danh hoặc lỗi chính tả thành thẻ thực tế, và phần chân trang hiển thị nội dung đã tìm kiếm. Tham số tùy chọn `count` đặt số lượng ảnh cần gửi, từ 1 đến 10 (mặc định: 4). Nếu có ít bài đăng phù hợp hơn, lệnh sẽ gửi các kết quả khả dụng.
Công tắc chỉ kiểm soát các công cụ của mình. Để giới hạn người có thể chạy `/booru search`, hãy dùng `Cài đặt máy chủ` > `Tích hợp` trong Discord.

Đánh giá tuân theo kênh. Các bài đăng chung và nhạy cảm hoạt động ở mọi nơi; các bài đăng nghi vấn và 18+ chỉ hoạt động trong các kênh giới hạn độ tuổi. Chủ đề (thread) tuân theo kênh chính và tin nhắn trực tiếp được tính là không giới hạn độ tuổi. Bài đăng có mức đánh giá trên mức chung được gắn thẻ `loli`, `shota` hoặc `toddlercon` sẽ không bao giờ được gửi hoặc đọc, ở bất kỳ kênh nào.
