---
title: "Tinh chỉnh hành vi"
sidebar:
  order: 3
---

Bạn có thể điều chỉnh các hành động TomoriBot được phép thực hiện và cách bot tạo câu trả lời trong `/config`, bao gồm trang quyền hạn. Xem [Nhiều persona](/vi/features/chatting-personality/multiple-personas/) để chỉnh tính cách và [Bộ nhớ](/vi/features/knowledge/memory/long-term-memory/) để chỉnh kiến thức.

Nếu có quyền `Quản lý máy chủ`, hãy chạy `/overrides` để xem kênh và persona nào có cài đặt riêng.
Mở `Model` rồi bỏ chọn những tùy chỉnh bạn muốn xóa. Trong `Prompt`, `Ghi chú` hoặc `Hành vi`,
chọn `Xem` để kiểm tra giá trị đã lưu và tìm nơi chỉnh sửa trong `/config`.
Khi bạn xóa prompt hoặc ghi chú, nội dung đã lưu cũng bị xóa. Hãy sao chép phần bạn muốn giữ
trước khi xác nhận.

## Tính năng: Những gì bot được phép làm
<!-- anchor: capabilities-what-shes-allowed-to-do -->

`/config` > `Plugin` kiểm soát các công cụ, bổ sung ngữ cảnh và duyệt phản hồi tùy chọn:

- **Các `Công cụ khả dụng`**: tạo hình ảnh, `Sử dụng sticker`, tạo chủ đề, quản lý tin nhắn, chặn người dùng, tự dạy, tin nhắn thoại, v.v. Mỗi nút chuyển đổi sẽ chuyển đổi công cụ phù hợp (xem [Công cụ & Tiện ích mở rộng](/features/capabilities/tools-and-extensions/built-in-tools/)), do đó, việc tắt `Sử dụng công cụ` sẽ vô hiệu hóa tất cả chúng cùng một lúc.
- **`Bổ sung ngữ cảnh`**: cá nhân hóa, biểu tượng cảm xúc trong câu trả lời và nhận thức về thời gian. Những thông tin này thêm thông tin vào lời nhắc của cô ấy để chúng tiếp tục hoạt động khi tính năng `Sử dụng công cụ` bị tắt.

Tính năng tóm tắt bộ nhớ ngắn hạn tự động được bật trong `/config` > `Hành vi` > `Bộ nhớ nâng cao`. Khi một khả năng bị tắt, cô ấy không thể thực hiện hành động đó bất kể người dùng có yêu cầu hay không.

## Duyệt bản nháp phản hồi
<!-- anchor: response-drafting -->

Bạn có thể bật `Duyệt phản hồi` khi chạy `/setup` hoặc trong `/config` > `Plugin`. Mặc định, tính năng này tắt. Người quản lý máy chủ thiết lập tính năng này cho tất cả persona, kể cả khi bot gửi phản hồi trong hàng đợi hoặc tạo phân cảnh. Tin nhắn riêng của bạn có cài đặt riêng.

Trước khi Tomori gửi phản hồi, người duyệt kiểm tra xem bản nháp có đúng giọng nhân vật và phù hợp với phân cảnh không. Mỗi lần duyệt tốn thêm thời gian và token. Người duyệt có thể yêu cầu viết lại một lần rồi kiểm tra lại bản đã sửa.

Trong `/config`, bạn có thể chọn model duyệt, đặt hướng dẫn và chọn nội dung người duyệt được xem. Trong mục `Kiểm tra quy tắc`, công cụ tích hợp sẵn tìm những chỗ lặp ngay trên máy chạy bot. Khi bạn bật `Hội thoại gần đây`, công cụ có thể so sánh bản nháp với những phản hồi gần đây của cùng persona. Báo cáo có thể khiến mỗi lần duyệt tốn thêm token. Chỉ người duyệt mới quyết định liệu cách diễn đạt lặp lại có làm giảm chất lượng phản hồi hay không. Chọn `Không có` để bỏ qua bước kiểm tra quy tắc khi duyệt hoặc chọn một công cụ kiểm tra văn phong trong workspace để gửi bản nháp cho công cụ đó.

## Biểu cảm
<!-- anchor: expressions -->

Biểu cảm giúp persona phản ứng bằng nhiều cách ngoài lời nói. Bot có thể dùng emoji và sticker của máy chủ, cùng những phản ứng bạn thêm: GIF yêu thích, ảnh chế nội bộ hoặc liên kết tới bất kỳ trang web nào. Mô tả tình huống phù hợp cho mỗi biểu cảm để bot gửi đúng lúc.

Thành viên có quyền `Quản lý máy chủ` mở `/expressions manage` để xem ba tab: `Emoji`, `Sticker` và `Tùy chỉnh`.

### Emoji và sticker của máy chủ

Chạy `/expressions initialize` để bot học khi nào nên dùng từng emoji và sticker. Những mục được thêm sau sẽ hiện là chưa khởi tạo trong `/expressions manage` cho đến khi bạn chạy lại lệnh. Chọn một mục rồi dùng `Chỉnh sửa` để sửa mô tả và cảm xúc, hoặc `Xóa thông tin` để xóa thông tin đó.

### Biểu cảm tùy chỉnh

Trong `Tùy chỉnh`, mở menu và chọn `+ Thêm biểu cảm tùy chỉnh`. Nhập tên, mô tả tình huống sử dụng, cảm xúc và một liên kết hoặc tệp. Bot đọc mô tả để quyết định lúc gửi, nên hãy viết cụ thể: "khi cuộc trò chuyện trở nên hỗn loạn" hữu ích hơn "hài hước".

Liên kết có thể trỏ tới bất kỳ nội dung nào. Bot đăng nguyên liên kết đã lưu, và Discord hiển thị như mọi liên kết khác: liên kết GIF từ trang như Tenor phát GIF, liên kết ảnh hiện ảnh, còn trang web hiện thẻ xem trước. Bạn có thể dùng liên kết để đùa, chẳng hạn gửi trang web của bệnh viện khi cuộc trò chuyện trở nên hỗn loạn. Liên kết phải bắt đầu bằng `https://`.

Tệp có thể là PNG, JPEG, WebP, GIF hoặc MP4, tối đa 10 MB.

Một máy chủ có thể lưu giữ 20 tệp và 40 liên kết theo mặc định. Liên kết tệp đính kèm Discord
được tính là một tệp, vì cô ấy giữ một bản sao trước khi liên kết của Discord hết hạn.

Mọi persona đều có thể dùng biểu cảm tùy chỉnh mới. Để giới hạn cho một số persona, chọn biểu cảm và dùng `Thêm persona`. Xóa persona cuối cùng khỏi danh sách sẽ cho phép tất cả persona dùng lại.

### Cách bot sử dụng

Khi bật tính năng dùng sticker trong `/config` > `Plugin`, bot gửi tối đa một biểu cảm mỗi câu trả lời, thành tin nhắn riêng trước, giữa hoặc sau phần văn bản. Bot không dùng biểu cảm trong [kênh nhập vai](#roleplay-channels). `/expressions manage` cho biết các persona đã dùng mỗi biểu cảm bao nhiêu lần.

## Kênh nhập vai
<!-- anchor: roleplay-channels -->

Trong kênh nhập vai, cô ấy không dùng emoji máy chủ, sticker hay biểu cảm tùy chỉnh. Thành viên cũng có thể sử dụng `/tool delete turn` trong các kênh nhập vai để xóa lượt mới nhất của cô ấy mà không cần có quyền Quản lý Máy chủ.

Định cấu hình các kênh nhập vai trong `/config` > `Kênh` > Quy tắc kênh.

## Tinh chỉnh quá trình tạo phản hồi
<!-- anchor: generation-tuning -->

- `/config` > `Model` > `Bộ lấy mẫu & Tham số văn bản`: các thông số lấy mẫu như nhiệt độ và top-p. Nhiệt độ cao hơn mang lại sự đa dạng hơn.
- `/config` > `Hành vi` > `Hành vi chung`: humanizer phản hồi. Tin nhắn theo nhịp thêm độ trễ và tạm dừng giữa các tin nhắn truyền phát. Cả chế độ theo nhịp lẫn hai tùy chọn tách câu/dấu câu đều yêu cầu truyền phát trực tiếp; buộc viết thường cũng hoạt động mà không cần truyền phát. Các cài đặt này áp dụng trên toàn máy chủ theo mặc định, hoặc cho từng persona riêng lẻ. `/setup` cung cấp các thói quen này dưới dạng bốn preset có sẵn.
- `/config` > `Hành vi` > `Hành vi chung`: giới hạn lịch sử tin nhắn. Tăng giới hạn để có ngữ cảnh trò chuyện sâu hơn, hoặc giảm bớt để tiết kiệm token. Đây là mức tối đa: lịch sử gần đây tăng dần, sau đó loại bỏ các tin nhắn cũ hơn theo từng đợt. Xem [Bên trong prompt](/features/knowledge/inside-the-prompt/) để biết về cửa sổ và quy tắc vị trí.

## Prompt hệ thống
<!-- anchor: system-prompt -->

Lời nhắc hệ thống nằm phía trên cá tính và định hình hành vi tổng thể:

- `/config` > `Hành vi` > `Hành vi chung`: đặt hướng dẫn hệ thống tùy chỉnh (tối đa 16.000 ký tự).
- `/config` > `Hành vi` > `Hành vi chung`: chọn từ các preset chỉ dẫn hệ thống. `Default + Image Generation Expert` bổ sung hướng dẫn về thẻ anime và trang phục nhân vật chính xác vào prompt mặc định (xem [Tra cứu thẻ](/features/capabilities/media-generation/image-generation/#tag-lookup)).
- `/config` > `Hành vi` > `Hành vi chung`: đặt lại về mặc định. Xác nhận hiển thị lời nhắc trước đó để bạn có thể khôi phục nó nếu vô tình xóa.
- `/config` > `Hành vi` > `Hành vi chung`: đặt `Ghi chú ngữ cảnh`, một chỉ dẫn hệ thống nằm gần tin nhắn cuối cùng, ở độ sâu bạn chọn. Dùng ghi chú này để nhắc những điều model hay quên trong các cuộc trò chuyện dài.

Dùng [macro prompt](/features/prompt-macros/) để chèn tên hoặc các công cụ khả dụng vào prompt hệ thống hoặc prefill phản hồi.

Khi [preset SillyTavern](/features/integrations/sillytavern-support/) đang hoạt động, nó sẽ điều khiển prompt hệ thống. Hãy tắt preset để chỉnh sửa lại prompt máy chủ đã lưu.

## Đầu ra không kiểm duyệt
<!-- anchor: uncensored-output -->

TomoriBot không có bộ lọc nội dung riêng: cô ấy không thêm lớp kiểm duyệt nào lên trên model và trả lời bằng bất cứ điều gì nhà cung cấp tạo ra. `/nsfw jailbreaks` không kích hoạt các tính năng bot ẩn; nó hoạt động xung quanh các bộ lọc phía nhà cung cấp chặt chẽ hơn mong muốn.

Nó chuyển đổi ba kỹ thuật độc lập (tất cả đều tắt theo mặc định):

- **Chèn nhắc**: thêm khối lệnh vào ngữ cảnh để hướng model tránh khỏi những từ chối không cần thiết.
- **Khoảng cách Unicode**: hoán đổi các khoảng trắng bình thường thành các khoảng trắng Unicode trông giống nhau để bộ lọc từ khóa không kích hoạt các cụm từ, áp dụng cho cả lời nhắc và câu trả lời của cô ấy.
- **Khử trùng**: làm xáo trộn các từ nhạy cảm vì cùng một lý do, trên cả yêu cầu và phản hồi.

Không điều nào trong số này thay đổi những gì model có thể làm; chúng chỉ giảm tần suất bộ lọc của nhà cung cấp chặn đầu ra bình thường. Một số tùy chọn này bị giới hạn độ tuổi; xem [Lệnh giới hạn độ tuổi](/vi/features/setup-administration/age-restricted-commands/).

## Diện mạo & thời gian

- `/config` > `Persona` > `Danh tính & Tính cách`: những gì cô ấy tự gọi mình.
- `/config` > `Hành vi` > `Hành vi chung`: múi giờ của máy chủ, được sử dụng để trả lời nhận biết thời gian và các tác vụ theo lịch trình.

---

Bạn đang tìm kiếm các biện pháp kiểm soát quản trị và chi phí (hạn ngạch, danh sách trắng, BYOK) thay vì hành vi? Những người sống trong [Kiểm duyệt máy chủ](/vi/features/setup-administration/server-moderation/).
