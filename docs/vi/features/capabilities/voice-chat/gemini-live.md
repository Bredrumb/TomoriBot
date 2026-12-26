---
title: "Gemini Live"
sidebar:
  order: 3
aiGenerated: true
---

Gemini Live là cuộc gọi riêng, trong đó Gemini nghe trực tiếp giọng bạn và trả lời bằng giọng
nói của persona bạn chọn, không cần model phiên âm hay tạo giọng nói riêng. Bạn cần khóa Google
có quyền truy cập Gemini Live 1.

## Bắt đầu cuộc gọi Live
<!-- anchor: start-a-live-call -->

1. Bật Google làm nhà cung cấp văn bản cá nhân để dùng khóa Gemini của bạn. Khóa Google của
   máy chủ có thể trả phí cho cuộc gọi nếu cả máy chủ và cài đặt cá nhân của bạn cho phép.
2. Bật `Tin nhắn thoại và trò chuyện thoại` và cấp cho bot các quyền trong phần
   [thiết lập](/features/capabilities/voice-chat/setup/#set-up-the-server).
3. Vào kênh thoại một mình và chạy `/voice join mode:Live`. Chọn một alter trong danh sách
   `persona` hoặc để trống để gọi persona chính. Đợi thông báo bot đang nghe rồi mới nói.

Chọn giọng cho persona trong `/config` > `Persona` > `Giọng nói` > `Giọng Live`, hoặc để trống
để dùng giọng mặc định của Google. Bạn có thể ngắt lời hoặc gõ bằng `/voice say`. Cuộc gọi kết
thúc khi bạn chạy `/voice leave`, rời phòng hoặc có người khác tham gia.

Khi máy chủ trả phí cho cuộc gọi, cooldown trò chuyện của máy chủ sẽ áp dụng. Nếu bạn nói
trong thời gian cooldown, cuộc gọi vẫn tiếp tục nhưng Gemini không nghe lượt đó. Xem thời
điểm có thể thử lại trong phần trò chuyện của kênh thoại, rồi đợi đến lúc đó và nói lại. Với
`/voice say`, chỉ bạn thấy cảnh báo.

## Gemini biết những gì
<!-- anchor: what-gemini-knows -->

Gemini dựa vào hội thoại mẫu của persona và biết bộ nhớ máy chủ của persona cùng những bộ nhớ
cá nhân mà bạn cho phép sử dụng. Tất cả đều được tính vào chi phí mỗi lượt. Hãy xếp các đoạn
hội thoại bạn thích lên đầu vì chỉ 8.000 ký tự đầu tiên được dùng. Chạy `/voice refresh` để tải
các chỉnh sửa hoặc bộ nhớ được lưu trong cuộc gọi.

Khi đã bật công cụ, Gemini có thể tìm kiếm trên web, đọc một trang, đặt lời nhắc, đọc hoặc
đăng tin trong kênh Discord, hoặc ngắt máy. Sau khi Gemini đọc kênh riêng tư, hãy chạy
`/voice refresh` trước khi nhờ đăng tin ở nơi khác.

Khi bật `Bản chép lời nói`, lời bạn nói và phần câu trả lời bạn đã nghe sẽ xuất hiện trong
phần trò chuyện của kênh thoại. TomoriBot có thể lưu bộ nhớ dài hạn từ cuộc gọi nếu model văn
bản dành cho cuộc gọi có cùng cách thanh toán với Live, chẳng hạn khi cả hai đều dùng khóa riêng
của bạn.
