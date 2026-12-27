---
title: Chính sách quyền riêng tư
description: Dữ liệu mà TomoriBot chính thức đọc, chia sẻ và lưu giữ, cùng cách xóa dữ liệu của bạn.
---

*Bản dịch này chỉ nhằm mục đích thuận tiện cho bạn tham khảo. Trong trường hợp có sự mâu thuẫn giữa bản dịch và bản tiếng Anh, bản tiếng Anh sẽ được ưu tiên áp dụng.*

Cập nhật lần cuối: 2026-12-10

Khi trả lời trong một kênh Discord, TomoriBot có thể đọc tin nhắn gần đây của bạn, kể cả khi bạn chưa từng dùng lệnh hay trả phí đăng ký. Người quản lý máy chủ phải thông báo cho thành viên biết về bot và chính sách này. Người chạy bản self-hosting kiểm soát bản cài đặt của mình.

Bạn có thể gửi yêu cầu về quyền riêng tư cho người vận hành qua email `privacy@tomoribot.app`.

## Dữ liệu bot đọc và lưu giữ

Để trả lời, TomoriBot đọc tin nhắn gần đây, nội dung đa phương tiện liên quan, thông tin về máy chủ và kênh, cùng thông tin hoạt động mà Discord cung cấp. Bot không lưu toàn bộ lịch sử trò chuyện. Những dữ liệu sau có thể còn lại sau khi bot trả lời.

- **Cài đặt và bộ nhớ.** Chúng tôi lưu ID Discord, hồ sơ, tùy chọn, lời nhắc, bộ nhớ cá nhân và máy chủ, cài đặt persona cùng các tệp người dùng thêm vào, gồm tài liệu có thể tìm kiếm, hình ảnh, mẫu giọng nói và bản chép lời. Nếu được bật, bộ nhớ ngắn hạn lưu các bản tóm tắt. Bot hoặc một thành viên khác có thể lưu thông tin nhạy cảm về bạn vào bộ nhớ dài hạn.
- **Cá nhân hóa.** Chúng tôi lưu dữ liệu phục vụ tìm kiếm được tạo từ từng mục bộ nhớ và thời điểm bot nhớ lại mục đó. Khi xóa một mục, dữ liệu này cũng được xóa theo. Mục bộ nhớ không dùng có thể hết hạn để nhường chỗ. Mục do thành viên tự thêm hoặc chỉnh sửa được giữ cho đến khi bị xóa. Khi persona bắt đầu trò chuyện, chúng tôi ghi lại persona, kênh, thành viên được tag, mục tiêu của persona (có thể nhắc đến thành viên đó) và việc có ai trả lời hay không. Khi tính năng cho phép persona tag thành viên được bật, những lần tương tác gần đây giúp xác định thành viên nào sẽ được tag.
- **Mức sử dụng và lỗi.** Chúng tôi lưu tổng mức sử dụng và đếm các thao tác trong phần cài đặt theo tài khoản, máy chủ và ngày. Số liệu này cho biết người dùng đã dùng mục điều khiển nào và không ghi giá trị họ nhập. Bản ghi lỗi có thể chứa ID, lệnh, thời gian xử lý và một phần yêu cầu bị lỗi. Nhật ký có thể chứa prompt, tin nhắn gần đây và nội dung bộ nhớ. Để có thể xem lại nội dung đã tạo, bot lưu prompt tạo ảnh và video cùng các bản chép lời thoại chưa đăng, kèm theo ID tin nhắn tương ứng.
- **Tài khoản và thanh toán.** Chúng tôi lưu thông tin xác thực và địa chỉ dịch vụ bạn cung cấp, các kết nối giữa các kênh và thông tin xác thực mà chúng tôi quản lý cho gói đăng ký. Thông tin xác thực được mã hóa khi lưu. Để cung cấp quyền lợi Patreon, chúng tôi liên kết ID Discord với ID thành viên Patreon của bạn và lưu cấp gói, trạng thái thanh toán, các mốc thời gian, thông tin tài trợ, hạn mức, chi tiêu và chi tiết yêu cầu như model, thời điểm và chi phí. Patreon xử lý thông tin thanh toán. Chúng tôi không giữ token đăng nhập Patreon của bạn sau khi liên kết.

## Ai nhận dữ liệu của bạn và vì sao

Nhà cung cấp mà bạn hoặc máy chủ chọn sẽ nhận tin nhắn, thông tin persona, tệp hoặc âm thanh giọng nói cần thiết để xử lý yêu cầu. Nhà cung cấp dịch vụ tìm kiếm web có thể nhận truy vấn và ngữ cảnh. Nhà cung cấp thực hiện tìm kiếm trong bộ nhớ hay tài liệu đã lưu có thể nhận nội dung văn bản của chúng cùng tin nhắn mới nhất, kể cả khi một nhà cung cấp khác viết câu trả lời. Trước khi persona tag một thành viên, model của máy chủ có thể nhận tên, thông tin hoạt động và các mục bộ nhớ cá nhân gần đây của thành viên đó, tùy theo cài đặt quyền riêng tư của họ.

Discord chuyển tin nhắn đến người nhận. Thành viên có quyền xuất persona có thể đăng mẫu giọng và bản chép lời của persona trong một gói persona công khai. Phòng Matrix đã kết nối chia sẻ tin nhắn với kênh Discord được liên kết. Patreon xác nhận tư cách thành viên. OpenRouter và các nhà cung cấp model của OpenRouter xử lý yêu cầu do gói đăng ký chi trả. Chúng tôi đối chiếu chi tiêu với OpenRouter. Các nhà cung cấp hạ tầng và lưu trữ giữ dữ liệu cần thiết để vận hành bot. Chúng tôi không bán dữ liệu cá nhân.

Dịch vụ chạy tại Phần Lan và lưu bản sao phục hồi tại Đức. Người vận hành truy cập dịch vụ từ Philippines. Discord, dịch vụ thành viên và các nhà cung cấp AI có thể xử lý dữ liệu tại Hoa Kỳ hoặc các quốc gia khác. Bạn có thể gửi email cho chúng tôi để biết biện pháp bảo vệ nào áp dụng khi chuyển dữ liệu và cách nhận bản sao các biện pháp đó.

Chúng tôi dùng dữ liệu để cung cấp các tính năng bạn yêu cầu và quyền lợi trả phí theo thỏa thuận với bạn. Chúng tôi cũng xử lý dữ liệu vì lợi ích chính đáng khi cung cấp tính năng trò chuyện trong máy chủ, bảo vệ dịch vụ, ngăn hành vi lạm dụng và việc cấp hạn mức trùng lặp, khắc phục sự cố và tìm hiểu người dùng gặp khó khăn khi dùng mục điều khiển nào. Bạn có thể gửi email để phản đối việc xử lý này. Khi bật bot, người quản lý không đồng ý thay cho từng thành viên.

## Thời gian lưu giữ dữ liệu

| Dữ liệu | Thời điểm xóa |
|---|---|
| Cài đặt, tệp, bộ nhớ đã lưu và số liệu gắn với tài khoản | Khi dữ liệu liên quan bị xóa, có tính đến quy định về bộ nhớ ở trên. Theo mặc định, bản tóm tắt trong bộ nhớ ngắn hạn hết hạn sau 90 ngày không hoạt động. |
| Khóa của nhà cung cấp và khóa dịch vụ tùy chọn do bạn cung cấp | Sau 90 ngày không có lần thử gửi yêu cầu dùng khóa để xác thực. Yêu cầu nhận phản hồi lỗi vẫn được tính là hoạt động. Với khóa chưa từng dùng, thời hạn được tính từ khi bạn thêm hoặc thay khóa. Khóa đã có trước khi bắt đầu theo dõi được giữ 90 ngày kể từ khi bắt đầu theo dõi. Việc xóa khóa ở đây không thu hồi khóa ở phía nhà cung cấp. |
| Bản ghi hiệu suất, ID tin nhắn của bot, prompt tạo nội dung đa phương tiện và bản chép lời thoại | Trong vòng 30 ngày. Nhật ký lỗi được giữ 90 ngày. |
| Cuộc trò chuyện do persona khởi xướng | Bản ghi hoạt động được giữ 30 ngày, còn mục tiêu của persona được giữ tối đa 90 ngày. Bản ghi mới nhất của mỗi kênh được giữ đến khi có bản mới thay thế, sau khi bỏ thông tin về thành viên được tag và chủ đề. |
| Bản ghi đăng nhập Patreon và cập nhật về tư cách thành viên | Theo mặc định, chúng tôi có thể xóa bản ghi sau một giờ kể từ khi lượt đăng nhập hoàn tất hoặc hết hạn. Bản cập nhật hết hạn sau 30 ngày theo mặc định. |
| Gói đăng ký | Liên kết tài khoản, tài trợ, quyền truy cập và khóa do chúng tôi quản lý được giữ trong thời gian tài khoản còn liên kết. Chi tiết sử dụng được giữ 90 ngày hoặc đến cuối kỳ đã trả phí hiện tại nếu kỳ đó kết thúc muộn hơn. Sau khi hủy liên kết, chúng tôi chỉ giữ một số ID thành viên và số liệu tổng trong 90 ngày, tính từ thời điểm muộn nhất trong ba mốc là hủy liên kết, kết thúc kỳ trả phí và xóa khóa do chúng tôi quản lý. Những bản ghi cần thiết cho một tranh chấp cụ thể hoặc nghĩa vụ pháp lý có thể được giữ lâu hơn. |
| Bản sao lưu | Các bản sao phục hồi thường được thay thế trong vòng khoảng bốn tuần. Nếu quá trình sao lưu hoặc kiểm tra bản sao gặp lỗi, các bản cũ có thể được giữ lâu hơn. Bản sao trong ảnh chụp nhanh của nhà cung cấp dịch vụ lưu trữ có thể còn lại cho đến khi ảnh chụp đó hết hạn hoặc bị xóa. Bản sao tạo thủ công để phục hồi hoặc di chuyển dữ liệu được xóa khi công việc hoàn tất. |

## Lựa chọn và quyền của bạn

- Dùng `/personal config` để chọn tin nhắn nào bot có thể thấy, cách bot dùng bộ nhớ và liệu persona có thể tag bạn hay không. Xem hoặc xóa mục bộ nhớ bằng `/personal memories` hoặc `/memories`. Dùng `/personal export` để xuất cài đặt và bộ nhớ.
- `/personal nuke` xóa cài đặt cá nhân, bộ nhớ, khóa, số liệu sử dụng và các lời nhắc bạn tạo hoặc người khác đặt cho bạn. Các lựa chọn từ chối thu thập dữ liệu vẫn có hiệu lực. Nếu muốn ngăn persona tag bạn, hãy tắt lại tùy chọn này. Bộ nhớ và tài liệu dùng chung được giữ lại sau khi bỏ thông tin về tác giả. **Nếu người khác lưu thông tin về bạn, bạn có thể gửi email trực tiếp cho chúng tôi để yêu cầu xóa**, kể cả khi bạn chưa từng dùng bot.
- Người quản lý máy chủ có thể chạy `/nuke` trước khi gỡ bot. Nếu chỉ gỡ bot, dữ liệu máy chủ vẫn được giữ để dùng khi mời bot trở lại. Hãy gửi email cho chúng tôi nếu bạn muốn truy cập, hủy liên kết hoặc xóa riêng các bản ghi gói đăng ký. Khi bạn hủy liên kết, quyền truy cập và tài trợ chấm dứt, chúng tôi xóa chi tiết sử dụng đã lưu cục bộ và yêu cầu xóa khóa do chúng tôi quản lý. Bạn cần hủy thanh toán định kỳ qua Patreon.
- Tùy theo luật áp dụng cho bạn, kể cả ở Khu vực Kinh tế châu Âu (EEA), Vương quốc Anh hoặc Thụy Sĩ, bạn có thể yêu cầu truy cập, sửa, xóa, hạn chế xử lý dữ liệu hoặc nhận bản sao dữ liệu ở định dạng có thể chuyển sang dịch vụ khác. Bạn cũng có thể phản đối việc xử lý hoặc khiếu nại với cơ quan có thẩm quyền tại địa phương. Xem [danh bạ cơ quan bảo vệ dữ liệu tại EEA](https://www.edpb.europa.eu/about-edpb/our-members_en), [Văn phòng Ủy viên Thông tin Vương quốc Anh](https://ico.org.uk/make-a-complaint/) hoặc [Ủy ban Quyền riêng tư Quốc gia Philippines](https://privacy.gov.ph/file-a-complaint/).

Dịch vụ dành cho người đủ tuổi tối thiểu mà Discord quy định tại quốc gia của họ (ít nhất 13 tuổi). Một số tính năng yêu cầu độ tuổi cao hơn. Nếu chúng tôi đang giữ dữ liệu về người chưa đủ tuổi tối thiểu, hãy gửi email cho chúng tôi và chúng tôi sẽ xóa dữ liệu đó. Khi có thay đổi quan trọng, chúng tôi thông báo trên [máy chủ Discord hỗ trợ](https://discord.gg/bjCfHm9QsB) hoặc trong kho mã nguồn của dự án và cập nhật ngày ở đầu trang. Xem [Điều khoản dịch vụ](/legal/terms-of-service/).
