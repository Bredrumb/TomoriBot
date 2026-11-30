---
title: Chính sách quyền riêng tư
description: Cách TomoriBot chính thức được host thu thập, sử dụng và xóa dữ liệu của bạn.
aiGenerated: false
---

*Bản dịch này chỉ nhằm mục đích thuận tiện cho bạn tham khảo. Trong trường hợp có sự mâu thuẫn giữa bản dịch và bản tiếng Anh, bản tiếng Anh sẽ được ưu tiên áp dụng.*

Cập nhật lần cuối: 2026-11-30

Chính sách này áp dụng cho TomoriBot chính thức được host trên Discord, gồm sử dụng cá nhân, trong Máy chủ và các yêu cầu được tài trợ. Nếu bạn self-hosting TomoriBot, bạn kiểm soát dữ liệu của mình; chính sách này không áp dụng cho bản sao đó.

## Tóm tắt về quyền riêng tư

- TomoriBot đọc tin nhắn gần đây để trả lời và gửi ngữ cảnh liên quan đến nhà cung cấp AI đã chọn. Chúng tôi không lưu các prompt được gửi để trả lời bằng văn bản hay lịch sử chat đi kèm trong đó, nhưng bộ nhớ ngắn hạn tùy chọn lưu các bản tóm tắt tạm thời.
- Chúng tôi giữ các cài đặt, bộ nhớ và tệp mà bạn hoặc Máy chủ chọn lưu. Một số bộ nhớ máy chủ có thể mô tả thành viên không cung cấp thông tin đó.
- Gói thành viên trả phí bổ sung liên kết tài khoản, tài trợ và bản ghi sử dụng để cung cấp quyền lợi và theo dõi hạn mức dùng chung. Chúng tôi không thu thập mật khẩu Patreon hay thông tin thẻ của bạn.
- Bạn có thể xem hoặc xóa phần lớn dữ liệu đã lưu bằng lệnh. Bản ghi gói đăng ký cần yêu cầu riêng qua hỗ trợ. Xóa dữ liệu bot không hủy việc tính phí trên Patreon.

## 1) Đối tượng áp dụng

Bao gồm cả thành viên có tin nhắn được TomoriBot đọc dù chưa bao giờ dùng lệnh. Người quản lý Máy chủ phải thông báo cho thành viên về bot và chính sách này. Đọc tài liệu hiện hành bằng `/legal privacy-policy` và `/legal terms-of-service`, hoặc xem [Điều khoản dịch vụ](/legal/terms-of-service/).

## 2) Dữ liệu lưu trữ và mục đích

Chúng tôi dùng dữ liệu đã lưu để cung cấp tính năng bạn chọn, ghi nhớ tùy chọn, quản lý quyền truy cập trả phí và duy trì dịch vụ.

### 2.1) Tài khoản và tùy chọn

Chúng tôi lưu ID người dùng Discord, lựa chọn quyền riêng tư cùng thông tin hồ sơ và tùy chọn mà bạn chọn lưu. Chúng tôi cũng giữ tổng mức sử dụng để bạn xem thống kê của mình, Máy chủ và các persona của Máy chủ. Các tùy chọn đã lưu của bạn bao gồm việc persona có được phép tag bạn để bắt đầu cuộc trò chuyện hay không (Persona tag bạn).

### 2.2) Bộ nhớ và cài đặt Máy chủ

Chúng tôi giữ bộ nhớ cá nhân và máy chủ, tùy chỉnh persona, lời nhắc và cài đặt Máy chủ để cung cấp các tính năng bạn cấu hình.

Khi một persona tự mình bắt đầu cuộc trò chuyện (Natural Nudges), chúng tôi ghi lại persona nào đã nói, kênh, liệu có ai trả lời hay không và thành viên được tag. Chúng tôi cũng lưu mục tiêu riêng của persona cho cuộc trò chuyện đó, mục tiêu này có thể đề cập đến thành viên đó.

Bộ nhớ ngắn hạn tùy chọn lưu bản tóm tắt cuộc trò chuyện. Các bộ nhớ đã lưu khác có thể mô tả những người không viết chúng. Chúng được giữ lại cho đến khi bị xóa, ngoại trừ việc tính năng suy giảm bộ nhớ có thể xóa một bộ nhớ không dùng để nhường chỗ khi bot lưu một bộ nhớ mới. Các bộ nhớ mà ai đó đã thêm hoặc chỉnh sửa bằng `/memories` hoặc `/personal memories` không bao giờ bị xóa theo cách này.

Tính năng suy giảm bộ nhớ áp dụng cho bộ nhớ máy chủ và bộ nhớ cá nhân. Nếu một model embedding được thiết lập, chúng tôi lưu trữ dữ liệu tìm kiếm được tính toán từ từng bộ nhớ và ghi lại mức độ gần đây của từng bộ nhớ khi xuất hiện trong cuộc trò chuyện, để bot có thể gợi lại các bộ nhớ có liên quan. Dữ liệu tìm kiếm được xóa cùng với bộ nhớ tương ứng. Cài đặt quyền riêng tư ngăn chặn việc dùng bộ nhớ cá nhân cũng đồng thời loại trừ những bộ nhớ đó khỏi tính năng tìm kiếm.

### 2.3) Khóa API và dịch vụ kết nối

Chúng tôi lưu khóa API, địa chỉ dịch vụ và thông tin xác thực bạn cung cấp cho nhà cung cấp AI, endpoint tùy chỉnh và máy chủ MCP, cùng liên kết giữa kênh Discord và phòng Matrix. Dịch vụ được host cũng quản lý thông tin xác thực truy cập qua gói đăng ký. Thông tin xác thực đã lưu được mã hóa.

### 2.4) Tệp bạn lưu

Chúng tôi giữ văn bản và thông tin tệp của tài liệu cơ sở kiến thức để bot tìm kiếm. Chúng tôi cũng lưu ảnh persona và, với nhân bản giọng nói, mẫu giọng cùng bản chép lời.

### 2.5) Bản ghi dịch vụ

Bản ghi lỗi và hiệu suất giúp điều tra sự cố. Chúng có thể gồm ID Discord, tên lệnh và chi tiết lỗi, nhưng không gồm cuộc trò chuyện hay nội dung tin nhắn. Chúng tôi cũng giữ mã định danh tin nhắn để quản lý tin nhắn bot đã gửi.

Khi bot tạo ảnh hoặc video, chúng tôi giữ lại prompt đã dùng cùng mã định danh của tin nhắn đó. Khi một persona gửi tin nhắn thoại mà bản chép lời không được đăng trong chat, chúng tôi cũng giữ lại lời mà persona đã nói theo cách tương tự. Điều này giúp các persona có thể đọc lại chúng trong những lần trả lời sau. Các dữ liệu này hết hạn sau 30 ngày.

### 2.6) Thành viên và sử dụng gói đăng ký

Liên kết Patreon kết nối tài khoản Discord với tư cách thành viên Patreon của bạn. Chúng tôi nhận cấp gói, trạng thái thanh toán và ngày tính phí từ Patreon để xác định quyền lợi.

Chúng tôi giữ thông tin tài trợ, sự cho phép tài trợ, tổng hạn mức và chi tiêu, cùng chi tiết yêu cầu như model, tính năng, chi phí, số token, thời gian và mã định danh. Mức sử dụng tại Máy chủ được tài trợ gắn với Máy chủ đó và trừ vào hạn mức của người tài trợ.

Bản ghi đăng nhập và cập nhật thành viên tạm thời giúp bảo vệ liên kết tài khoản và tránh cập nhật trùng lặp. Token đăng nhập Patreon của chính bạn không được giữ sau khi liên kết.

## 3) Dữ liệu đọc nhưng không lưu

TomoriBot tạm đọc tin nhắn gần đây, nội dung đa phương tiện liên quan, thông tin Máy chủ và kênh, cùng trạng thái hiện diện có sẵn để trả lời. Những dữ liệu này không được lưu thành lịch sử chat. Phần nội dung tin nhắn duy nhất mà chúng tôi giữ lại là prompt và lời thoại của nội dung đa phương tiện do bot tạo (Mục 2.5). Bản tóm tắt bộ nhớ ngắn hạn và tệp bạn chủ động lưu được xử lý như mô tả ở trên.

## 4) Bên nhận dữ liệu

- **Nhà cung cấp AI:** nhà cung cấp đã chọn nhận prompt, ngữ cảnh trò chuyện liên quan, thông tin persona và nội dung đa phương tiện cần cho văn bản, ảnh, video, giọng nói hoặc tìm tài liệu. Trước khi persona tag ai đó để bắt đầu trò chuyện, model nhận tên hiển thị, hoạt động hiện tại và bộ nhớ gần đây của họ trừ khi họ đã ẩn chúng. Yêu cầu qua gói đăng ký dùng OpenRouter và các nhà cung cấp của model đã chọn. Chúng tôi kiểm tra chi tiêu với OpenRouter để áp dụng hạn mức.
- **Patreon:** việc liên kết cho phép chúng tôi xác minh tư cách thành viên. Patreon cung cấp cập nhật tài khoản và thành viên; Patreon và các đơn vị thanh toán của họ xử lý thanh toán và thông tin thanh toán.
- **Nhà cung cấp tìm kiếm:** khi dùng tìm kiếm web, nhà cung cấp nhận truy vấn và ngữ cảnh liên quan.
- **Matrix:** khi cấu hình cầu nối, tin nhắn được chia sẻ giữa kênh Discord và phòng Matrix đã liên kết.
- **Nhà cung cấp hosting và lưu trữ:** xử lý và lưu dữ liệu cần thiết để chạy TomoriBot.

Các dịch vụ này có thể xử lý dữ liệu ngoài quốc gia của bạn và có chính sách riêng về quyền riêng tư và thời gian lưu giữ. Chúng tôi không bán dữ liệu cá nhân; chỉ chia sẻ để cung cấp tính năng bạn dùng hoặc khi pháp luật yêu cầu.

## 5) Thời gian lưu giữ

| Dữ liệu | Thời gian lưu |
|---|---|
| Khóa API nhà cung cấp và dịch vụ tùy chọn do người dùng cung cấp, gồm khóa luân phiên | 90 ngày không có lần thử gửi yêu cầu xác thực |
| Bản tóm tắt bộ nhớ ngắn hạn | Mặc định 90 ngày sau hoạt động gần nhất |
| Nhật ký lỗi | 90 ngày |
| Bản ghi hiệu suất, mã định danh tin nhắn bot, cùng prompt và lời thoại của nội dung đa phương tiện đã tạo | 30 ngày |
| Bản ghi Natural Nudges | 30 ngày; mục tiêu riêng của persona tối đa 90 ngày; gợi ý gần nhất của mỗi kênh được giữ lại, không kèm thành viên được tag hoặc chủ đề, cho đến khi một gợi ý mới hơn trong kênh đó thay thế |
| Bản ghi cập nhật thành viên Patreon | Mặc định 30 ngày |
| Bản ghi đăng nhập Patreon đã hoàn tất hoặc hết hạn | Mặc định đủ điều kiện xóa sau một giờ |
| Chi tiết sử dụng gói đăng ký | 90 ngày; bản ghi kỳ hiện tại giữ đến khi kỳ kết thúc nếu muộn hơn |
| Bản sao phục hồi cơ sở dữ liệu | Bảy ngày |
| Bản sao tự động khi khởi động | Tối đa năm bản; bản cũ bị xóa khi có bản mới |
| Liên kết thành viên, trạng thái truy cập, tài trợ và khóa được quản lý | Trong thời gian liên kết; liên hệ hỗ trợ để hủy liên kết hoặc xóa |
| Mã định danh thành viên và tổng hạn mức/chi tiêu giữ sau hủy liên kết | 90 ngày từ thời điểm muộn nhất trong ba mốc: hủy liên kết, hết kỳ trả phí và hoàn tất xóa khóa nhà cung cấp |
| Cài đặt, bộ nhớ, thông tin xác thực và tệp khác đã lưu | Đến khi xóa bằng các công cụ tại Mục 6 |

Yêu cầu bị nhà cung cấp trả lỗi vẫn được tính là hoạt động của khóa. Khóa chưa từng dùng được tính từ lúc thêm hoặc thay thế; khóa đã lưu khi bắt đầu theo dõi có đủ 90 ngày gia hạn. Nhập lại khóa đã xóa qua `/providers` hoặc `/personal providers` để khôi phục dịch vụ. Xóa khỏi cơ sở dữ liệu không thu hồi khóa ở nhà cung cấp hoặc xóa các bản sao lưu còn được giữ.

Bản ghi hết hạn được xóa trong đợt dọn dẹp định kỳ. Chúng tôi có thể giữ bản ghi kế toán liên quan lâu hơn vì một tranh chấp cụ thể chưa giải quyết hoặc nghĩa vụ pháp lý, rồi xóa khi không còn cần thiết. Tổng chi tiêu có thể còn sau khi chi tiết sử dụng bị xóa. Dữ liệu đã xóa có thể còn trong bản sao lưu: bản sao phục hồi cơ sở dữ liệu hết hạn sau bảy ngày, còn bản sao lúc khởi động giữ đến khi bị thay thế. Bản sao riêng cho phục hồi hoặc di chuyển được xóa khi công việc hoàn tất.

Gỡ bot vẫn giữ dữ liệu Máy chủ để dùng khi mời lại; hãy chạy `/nuke` trước nếu muốn xóa. Hủy tính phí không xóa bản ghi thành viên.

## 6) Xem, xuất hoặc xóa dữ liệu

| Việc bạn muốn làm | Nơi thực hiện |
|---|---|
| Kiểm soát mức hiển thị tin nhắn và việc dùng bộ nhớ cá nhân | `/personal config` |
| Chặn persona tag bạn để bắt đầu trò chuyện | `/personal config` > `Quyền riêng tư` > `Persona tag bạn` |
| Xem hoặc xóa bộ nhớ cá nhân | `/personal memories` |
| Xem hoặc xóa bộ nhớ và tài liệu Máy chủ | `/memories` |
| Xuất cài đặt hoặc bộ nhớ cá nhân | `/export personal config`, `/export personal memories` |
| Xuất cài đặt hoặc bộ nhớ Máy chủ | `/export config`, `/export memories` |
| Đặt lại cài đặt cá nhân | `/reset personal config` |
| Xóa dữ liệu cá nhân mô tả dưới đây trên mọi Máy chủ | `/personal nuke` |
| Xóa dữ liệu một Máy chủ (chỉ người quản lý) | `/nuke` |

`/personal nuke` xóa cài đặt cá nhân, bộ nhớ, thông tin xác thực và cấu hình nhà cung cấp đã lưu, số lượt sử dụng, cùng lời nhắc bạn tạo hoặc được đặt cho bạn. Xóa phản hồi của bạn cũng có thể ảnh hưởng cách persona hành xử với thành viên khác.

Bộ nhớ và tài liệu Máy chủ bạn cung cấp vẫn còn, nhưng bỏ liên kết tác giả; hãy nhờ người quản lý xóa bằng `/memories`. Nếu bộ nhớ hoặc tài liệu chung chứa dữ liệu cá nhân về bạn mà bạn không thể yêu cầu xóa, hãy liên hệ trực tiếp theo Mục 9. Không cần người quản lý cho phép để yêu cầu xem xét và xóa.

Cài đặt quyền riêng tư giới hạn mức hiển thị tin nhắn và cá nhân hóa; không xóa bộ nhớ hiện có. Lựa chọn từ chối thu thập được giữ sau khi xóa để việc thu thập không âm thầm bật lại. Lựa chọn Persona tag bạn là một cài đặt cá nhân hóa, vì vậy `/personal nuke` sẽ xóa nó; hãy tắt lại Persona tag bạn sau đó nếu bạn vẫn muốn tắt.

Với gói đăng ký, dùng bảng đăng ký để xem hạn mức, tài trợ hoặc ngừng tài trợ một Máy chủ. Hủy gia hạn trên Patreon; ngừng tài trợ hoặc xóa dữ liệu bot không ngừng tính phí.

Liên hệ theo Mục 9 để truy cập, hủy liên kết hoặc xóa bản ghi gói đăng ký; xuất dữ liệu thông thường và `/personal nuke` không bao gồm chúng. Hủy liên kết xóa liên kết tài khoản, quyền truy cập, tài trợ và chi tiết sử dụng cục bộ, đồng thời yêu cầu xóa khóa nhà cung cấp được quản lý. Một số bản ghi kế toán giới hạn có thể còn như Mục 5 mô tả.

## 7) Bảo vệ dữ liệu

Thông tin xác thực truy cập đã lưu được mã hóa. Kết nối cơ sở dữ liệu được mã hóa và xác minh danh tính máy chủ. Quyền truy cập giới hạn cho môi trường chạy bot và người vận hành có quyền truy cập hạ tầng.

Không hệ thống nào hoàn toàn an toàn. Tránh cung cấp thông tin rất nhạy cảm hoặc dữ liệu cần xử lý đặc biệt.

## 8) Dữ liệu trẻ em

TomoriBot không hướng đến người chưa đủ tuổi tối thiểu của Discord tại quốc gia của họ, ít nhất là 13 tuổi. Chúng tôi không cố ý thu thập dữ liệu của người dưới tuổi đó. Hãy liên hệ nếu bạn cho rằng chúng tôi đang giữ dữ liệu như vậy; chúng tôi sẽ xóa. Một số nhà cung cấp và tính năng đăng ký yêu cầu tuổi cao hơn, như Điều khoản dịch vụ giải thích.

## 9) Liên hệ

Với câu hỏi về quyền riêng tư hoặc yêu cầu không thể thực hiện bằng lệnh, gửi email đến `redacted@example.invalid` hoặc liên hệ trong [máy chủ Discord hỗ trợ TomoriBot chính thức](https://discord.gg/bjCfHm9QsB). Dùng email hoặc tin nhắn trực tiếp cho dữ liệu cá nhân và vấn đề bảo mật, thay vì issue GitHub công khai.

## 10) Thay đổi

Chúng tôi thông báo thay đổi quan trọng qua Discord hỗ trợ hoặc repository dự án và cập nhật ngày ở đầu chính sách.

## 11) Người dùng quốc tế và GDPR

Nếu ở EEA, Vương quốc Anh hoặc Thụy Sĩ, luật bảo vệ dữ liệu áp dụng cho bạn quyền truy cập, sửa, xóa, hạn chế và nhận bản sao dữ liệu ở định dạng có thể chuyển, cũng như phản đối xử lý. Dùng các công cụ trên hoặc liên hệ chúng tôi.

Chúng tôi xử lý dữ liệu để thực hiện thỏa thuận với bạn, gồm tính năng bạn yêu cầu và quyền lợi trả phí. Chúng tôi dựa trên lợi ích chính đáng để cung cấp trò chuyện nhóm do Máy chủ cấu hình, bảo vệ dịch vụ, ngăn lạm dụng và cấp hạn mức trùng lặp, duy trì độ tin cậy, đồng thời cân nhắc quyền và lựa chọn riêng tư của thành viên. Người quản lý bật tính năng không có nghĩa mọi thành viên đã đồng ý. Bạn có thể dùng các công cụ riêng tư trên hoặc liên hệ để phản đối xử lý.
