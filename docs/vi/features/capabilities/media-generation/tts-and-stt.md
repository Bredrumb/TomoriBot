---
title: "Giọng nói: TTS & STT"
sidebar:
  order: 3
---

TomoriBot có thể nói và nghe trong Discord: gửi câu trả lời bằng giọng nói bằng tính năng chuyển văn bản thành giọng nói (TTS) và chuyển âm tin nhắn sang ngữ cảnh hội thoại bằng tính năng chuyển lời nói thành văn bản (STT).

Chọn các nhà cung cấp giọng nói trong `/providers`, hoặc dùng `/personal providers` cho các model giọng nói Google, OpenRouter hoặc ElevenLabs của riêng bạn. Bạn cũng có thể chạy các model giọng nói cục bộ trên phần cứng của riêng mình.

## Text-to-Speech
<!-- anchor: text-to-speech -->

Một persona chỉ gửi tối đa một tin nhắn thoại cho mỗi phản hồi.

### Giọng đọc Google và OpenRouter

Việc thêm Google sẽ chọn Gemini Flash TTS cho `TTS (Thiết kế giọng đọc)`. Thêm OpenRouter sẽ chọn Fish S2.1 Pro trả phí cho `TTS (Sao chép giọng đọc)`, đồng thời chỉ điền Seed Audio 1.0 vào `TTS (Thiết kế giọng đọc)` khi vị trí đó đang trống. OpenRouter không bao giờ thay thế thiết kế Gemini hoặc Vertex mà bạn đã chọn, do đó cả hai nhà cung cấp đều có thể cùng hoạt động. Nếu bạn đã thêm OpenRouter trước khi có Seed, vị trí Thiết kế của bạn sẽ vẫn trống cho đến khi bạn chọn Seed. Việc thêm lại khóa OpenRouter cũng sẽ điền Seed vào vị trí Thiết kế đang trống, bao gồm cả vị trí bạn đã chủ động xóa. Flash-Lite và Fish miễn phí yêu cầu chọn model rõ ràng; tình trạng sẵn có và hạn mức của nhà cung cấp vẫn được áp dụng. Dùng `/config` > Model > Chuyển đổi model để thay đổi hoặc xóa một trong hai vị trí.
Các lựa chọn cá nhân và nút bật/tắt nằm trong `/personal config` > Model > Chuyển đổi model. Tắt một chế độ cá nhân cho phép chế độ đó sử dụng lựa chọn của máy chủ trong khi chế độ kia vẫn hoạt động.

Hãy dùng khóa API cho nhà cung cấp trong cùng phạm vi với lựa chọn. Chỉ đăng ký gói trò chuyện thôi thì chưa đủ quyền truy cập API. [Gói API miễn phí](https://ai.google.dev/gemini-api/docs/pricing) của Gemini có hạn mức dự án và các yêu cầu về điều kiện sử dụng; hãy kiểm tra quyền truy cập trong AI Studio. Fish miễn phí là một mã model riêng biệt, `fish-audio/s2.1-pro-free:free`, và phải được chọn rõ ràng. Sự cố với model miễn phí cá nhân vẫn có thể dự phòng sang lựa chọn trả phí của máy chủ khi bật "Dự phòng bằng model máy chủ".

Trong `/config` > `Persona` > `Giọng nói`, chọn `Mô tả giọng đọc` để lưu phần mô tả tối đa 1.000 ký tự. Bạn có thể soạn trước khi chọn model. Để dùng Fish hoặc một model sao chép cục bộ, hãy thêm bản tham chiếu trong `/config` > `Model` > `Tham số & Giọng đọc TTS` rồi gán trên trang Giọng nói của persona. Cả hai nguồn giọng đọc vẫn được lưu khi bạn đổi nhà cung cấp.

Mỗi nguồn cần một model tương thích. Khi cả hai nguồn đều dùng được, mặc định TomoriBot sẽ thử mẫu tham chiếu trước. Để ưu tiên phần mô tả, mở `/config` > `Persona` > `Giọng nói` > `Ưu tiên nguồn giọng đọc` rồi chọn `Thiết kế giọng đọc`. Thẻ persona xuất ra ở định dạng PNG hoặc JSON có cả phần mô tả và lựa chọn ưu tiên, nhưng không chứa bản ghi âm tham chiếu, thông tin gán mẫu hay mã giọng đọc tại nhà cung cấp.

Nếu không đọc được mẫu tham chiếu hoặc nhà cung cấp dịch vụ sao chép giọng đọc gặp lỗi, TomoriBot có thể thử dùng phần mô tả đã lưu một lần. Nhà cung cấp có thể tính phí cả hai lần thử. Nếu bạn chỉ định nguồn giọng đọc hoặc model, TomoriBot sẽ không tự chuyển sang phần mô tả.

Chạy `/generate voice-message` để nhập một kịch bản ngắn, hoặc yêu cầu persona gửi tin nhắn thoại. Lệnh này cũng chấp nhận mô tả một lần hoặc tải lên bản tham chiếu.

Tham số tùy chọn `model` chọn model giọng nói tương thích hoặc endpoint máy chủ cho tin nhắn này.
Các mục cá nhân hiển thị `(qua nhà cung cấp cá nhân)`. Lựa chọn này giữ nguyên các giá trị mặc định đã lưu của bạn, và việc chọn model
rõ ràng sẽ không dự phòng sang model khác nếu quá trình tạo thất bại. Hãy để trống để định tuyến bình thường.

Các phần mô tả đã lưu sẽ tái sử dụng danh tính giọng đọc Gemini; việc chỉnh sửa sẽ hủy danh tính đó. Phần mô tả dùng một lần tạo ra danh tính tạm thời mà bot sẽ xóa sau khi tạo xong. Quá trình dọn dẹp thất bại sẽ được thử lại khi sử dụng lại thông tin xác thực đó; quản trị viên có thể cần xóa các giọng đọc trong bảng điều khiển của nhà cung cấp sau sự cố hoặc lỗi hết thời gian chờ không rõ ràng.
Google lưu trữ danh tính đã thiết kế trong dự án API. Tính năng sao chép âm thanh tham chiếu của Gemini được hoãn lại cho đến khi bot có thể thu thập các bản ghi âm đồng ý.

Seed Audio hoạt động khác với Gemini. Nó xây dựng giọng đọc từ mô tả mỗi lần phát âm, vì vậy cùng một mô tả có thể nghe hơi khác nhau giữa các tin nhắn. Nếu bạn cần giọng đọc luôn giữ nguyên, hãy dùng Gemini hoặc mẫu tham chiếu. Seed hoạt động tốt nhất bằng tiếng Anh và tiếng Trung, đồng thời tạo tối đa hai phút âm thanh cho mỗi tin nhắn, do đó kịch bản của nó dừng ở mức 1.100 ký tự. Phần mô tả, chỉ dẫn đọc và kịch bản cũng dùng chung tổng cộng 2.048 ký tự, vì vậy mô tả dài sẽ để lại ít chỗ hơn cho kịch bản. Kịch bản không vừa sẽ bị từ chối trước khi gửi bất cứ điều gì, và bot sẽ yêu cầu bạn rút ngắn lại.
OpenRouter tính phí Fish theo số byte UTF-8, Seed theo số giây âm thanh và Qwen theo số token. Để chuyển sang Gemini hoặc xóa vị trí này, hãy dùng `/config` > Model > Chuyển đổi model.

Các lỗi giọng nói cá nhân tuân theo cài đặt "Dự phòng bằng model máy chủ" và quyền hạn máy chủ. Lần chuyển dự phòng thành công sẽ xuất hiện trong biên nhận lệnh. Các nhà cung cấp có thể tính phí cho các tác vụ thất bại hoặc bị hủy; giới hạn kịch bản và âm thanh không đóng vai trò như mức trần chi tiêu.

### ElevenLabs

ElevenLabs cung cấp model sao chép giọng và phiên âm. Thêm khóa trong `/providers` sẽ chọn `eleven_v4` cho Sao chép giọng đọc. Bạn có thể chuyển sang `eleven_v4_turbo` (nhanh hơn, dùng một nửa số credit mỗi ký tự), `eleven_v3` hoặc `eleven_multilingual_v2` (cho giọng được tinh chỉnh trước v3). Các model v3 và v4 thể hiện chỉ dẫn trong ngoặc như `[whispers]`; `eleven_multilingual_v2` xóa chúng trước khi đọc.

Bạn cũng có thể thêm khóa trong `/personal providers` và chọn model ElevenLabs trong `/personal config`. Giọng persona thuộc tài khoản khác dùng khóa máy chủ nếu bật dự phòng máy chủ. Khi chuyển sang model sao chép khác, persona vẫn có thể dùng giọng ElevenLabs nếu các model đã chọn không đọc được mẫu hoặc mô tả của persona. Xóa khóa ElevenLabs trong `/providers` để dừng các yêu cầu đó trên tài khoản máy chủ.

ElevenLabs cũng có thể đọc mẫu giọng đã lưu của persona. Gán mẫu từ thư viện giọng và chọn ElevenLabs cho Sao chép giọng đọc. Yêu cầu đầu tiên tạo một giọng trên tài khoản có khóa đang được dùng. Việc này cần Instant Voice Cloning và một vị trí giọng trống. Các persona dùng chung mẫu sẽ dùng lại cùng giọng sao chép trên tài khoản đó. Chủ tài khoản có thể tải clip từ ElevenLabs.

Để nhập một Instant Voice Clone có sẵn, chọn model ElevenLabs cho Sao chép giọng đọc trong `/config` > `Model` > `Chuyển đổi model`. Sau đó mở `Tham số & Giọng đọc TTS` và chọn `Nhập từ ElevenLabs`. Tài khoản ElevenLabs của máy chủ phải sở hữu giọng đó. Các clip đã tải lên được ghép thành một mẫu thư viện. Gán mẫu cho persona để dùng với model sao chép khác.

### Các engine clone giọng nói cục bộ (self-hosted)

Trên các phiên bản self-hosting, bạn có thể chạy máy chủ sao chép giọng nói cục bộ. Quy trình làm việc: khởi động máy chủ, đăng ký kết nối và model của nó trong `/providers`, chọn nó trong `/providers`, rồi chọn **+ Thêm mẫu giọng** trong danh sách giọng dưới `/config` > `Persona` > `Giọng nói` để tải lên mẫu tham chiếu và gán cho persona đó trong một bước, hoặc quản lý toàn bộ thư viện dưới `/config` > `Model` > `Tham số & Giọng đọc TTS`. Mọi định dạng âm thanh đều được chấp nhận (tự động chuyển đổi sang WAV đơn âm); các clip dài 10 đến 20 giây không có nhạc nền là hiệu quả nhất.

Mỗi động cơ có hướng dẫn thiết lập riêng:

- [Chatterbox-Turbo/Nano](/vi/self-hosting/local-endpoints/text-to-speech/chatterbox/): nhân bản giọng nói tiếng Anh nhanh chóng với các thẻ cảm xúc như `[laugh]`.
- [Qwen3-TTS](/vi/self-hosting/local-endpoints/text-to-speech/qwen3tts/): đa ngôn ngữ (10 ngôn ngữ) cộng với chế độ VoiceDesign ngôn ngữ tự nhiên.
- [MOSS-TTS](/vi/self-hosting/local-endpoints/text-to-speech/moss/): nhân bản đa ngôn ngữ và thiết kế giọng nói tiếng Anh hoặc tiếng Trung.
- [IrodoriTTS](/vi/self-hosting/local-endpoints/text-to-speech/irodoritts/): Công cụ chuyên dụng của Nhật Bản đọc biểu tượng cảm xúc dưới dạng tín hiệu cảm xúc.

Xem [Bảng so sánh chuyển văn bản sang giọng nói](/vi/self-hosting/local-endpoints/text-to-speech/) để biết hướng dẫn về phần cứng và danh sách công cụ đầy đủ.

## Speech-to-Text
<!-- anchor: speech-to-text -->

Model phiên âm biến tệp đính kèm âm thanh thành văn bản mà TomoriBot có thể sử dụng trong cuộc trò chuyện. Hãy chọn model này riêng biệt với TTS trong `/config` > `Model` > `Chuyển đổi model` bằng cách chọn một nhà cung cấp, sau đó chọn một model. Chọn `- Không có model` để dừng phiên âm bằng khóa của máy chủ. Google, Vertex AI, OpenRouter và ElevenLabs cung cấp các model phiên âm hosted, và việc thêm một trong các khóa của họ sẽ chọn model mặc định khi chưa có model nào khác phiên âm. OpenRouter liệt kê nhiều model phiên âm; hãy đăng ký bất kỳ model nào theo ID model của nó trong `/providers`. ElevenLabs cung cấp `scribe_v3` (mặc định) và `scribe_v2` cũ hơn. Endpoint phiên âm tùy chỉnh chỉ dành cho máy chủ. Đối với các tùy chọn cục bộ, hãy xem [Speech-to-Text guides](/self-hosting/local-endpoints/speech-to-text/).

Bạn cũng có thể chọn model phiên âm cá nhân trong `/personal config`. Khi đó tin nhắn thoại của riêng bạn sẽ dùng khóa của bạn trước và chuyển sang model của máy chủ nếu tính năng dự phòng máy chủ được bật. Phiên âm hosted được tính phí bởi nhà cung cấp cho mỗi tin nhắn thoại mà nó phiên âm.

Bản chép lời mặc định bị tắt, và văn bản vẫn được đưa vào ngữ cảnh cuộc trò chuyện. Hãy bật `Bản chép lời nói` trong `/config` > `Hành vi` > `Hành vi thông báo` để đăng bản chép lời trong cuộc trò chuyện. Khi tính năng này tắt, TomoriBot nhớ mỗi bản chép lời trong hai giờ, vì vậy tin nhắn thoại vẫn còn trong cuộc trò chuyện gần đây sau thời gian đó, hoặc sau khi khởi động lại, sẽ được phiên âm và tính phí lại.
