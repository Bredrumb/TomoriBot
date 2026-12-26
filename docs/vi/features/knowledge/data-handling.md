---
title: "Xử lý dữ liệu"
sidebar:
  order: 4
---

Xuất, sao lưu, nhập hoặc xóa cài đặt, kỷ niệm và cá tính của bạn bằng lệnh gạch chéo Discord. Để biết điều khoản dịch vụ và chi tiết về quyền riêng tư, hãy xem `/legal terms-of-service` và `/legal privacy-policy`.

:::note
Trang này bao gồm các điều khiển của người dùng trong Discord. Trên các phiên bản self-hosting, sao lưu và khôi phục cơ sở dữ liệu đầy đủ là các hoạt động phía máy chủ; xem [Bảo trì & Sao lưu](/vi/self-hosting/maintenance/).
:::

## Những gì cô ấy lưu trữ

### Dữ liệu được lưu trữ

- Bộ nhớ máy chủ và bộ nhớ cá nhân, dữ liệu tìm kiếm và bản ghi sử dụng gần đây của chúng, cùng các lorebook tự tạo
- Hồ sơ persona, đặc điểm và ví dụ đối thoại
- Cài đặt cấu hình máy chủ
- Khóa API của nhà cung cấp được mã hóa
- Siêu dữ liệu biểu cảm, quy tắc truy cập persona và phương tiện biểu cảm đã tải lên
- Prompt của ảnh và video được tạo, cùng nội dung lời nói của các tin nhắn thoại không được đăng bản chép lời trong chat (30 ngày)

### Không được lưu trữ

- Lịch sử tin nhắn Discord (tin nhắn không được lưu trữ trong nhật ký tin nhắn liên tục)

### Đã gửi tới các nhà cung cấp AI của bạn

Bất cứ khi nào được kích hoạt, TomoriBot sẽ tìm nạp các tin nhắn gần đây trong kênh cùng với các bộ nhớ có liên quan làm ngữ cảnh cho model. Bot không đọc hoặc xử lý tin nhắn bên ngoài những lần kích hoạt đó.

Khi một model embedding được thiết lập, nhà cung cấp của nó sẽ nhận tin nhắn mới nhất cùng văn bản tài liệu và bộ nhớ mà nó tìm kiếm. Đây có thể là nhà cung cấp khác với nhà cung cấp tạo câu trả lời. Bộ nhớ cá nhân bị ẩn bởi cài đặt quyền riêng tư sẽ không được đưa vào tìm kiếm. Dữ liệu tìm kiếm được xóa cùng với bộ nhớ tương ứng; xem [Suy giảm bộ nhớ](/features/knowledge/memory/memory-decay/) để biết về việc tự động tạm nghỉ và thay thế.

:::note
Nhà cung cấp AI mà bạn đã chọn (Google, OpenRouter, NovelAI, …) xử lý tin nhắn theo chính sách quyền riêng tư của riêng họ. Tránh chia sẻ thông tin cá nhân nhạy cảm hoặc dữ liệu bí mật.
:::

### Tùy chọn Duyệt bản nháp phản hồi
<!-- anchor: response-drafting-selections -->

`/config` > `Plugin` > `Duyệt phản hồi` lưu trữ các lựa chọn người duyệt, model Quyết định, công cụ kiểm tra quy tắc tùy chọn, prompt và các mục duyệt được bật cho máy chủ hoặc DM đó. Khi Bật, câu trả lời sẽ được duyệt trước khi gửi. Yêu cầu công cụ chỉ được duyệt trước khi thực thi khi `Lệnh gọi công cụ` được bật. Một công cụ kiểm tra tùy chọn sẽ nhận văn bản câu trả lời đang chờ xử lý và chỉ gửi các phát hiện khuyến nghị cho người duyệt. Việc bỏ qua quyết định sẽ không hoạt động cho đến khi có xác thực được gắn nhãn, và các lựa chọn Quyết định đã lưu sẽ không thực hiện các cuộc gọi trả phí khi chưa có hiệu chuẩn. Tắt tính năng này sẽ giữ nguyên các câu trả lời và công cụ thông thường mà không cần yêu cầu duyệt.

Người duyệt được chọn luôn nhận được câu trả lời đang chờ xử lý, tin nhắn kích hoạt và đích phản hồi. `Mục cần kiểm tra` kiểm soát ngữ cảnh bổ sung nào đã cấp cho tác giả mà người duyệt sẽ nhận: chỉ dẫn nhân cách, hội thoại mẫu, hội thoại gần đây, ký ức và ngữ cảnh khác, cùng các lệnh gọi công cụ. Chỉ dẫn nhân cách, hội thoại mẫu và hội thoại gần đây bắt đầu ở trạng thái bật. Ký ức và ngữ cảnh khác bao gồm mối quan hệ giữa những người tham gia có thể thấy và tài liệu. Khi `Lệnh gọi công cụ` được bật, người duyệt sẽ nhận kết quả đã hoàn thành và định nghĩa công cụ có sẵn; một yêu cầu đề xuất bao gồm mục tiêu chính xác và các đối số, bao gồm bất kỳ văn bản tin nhắn nào. Việc duyệt không bổ sung tra cứu hồ sơ cá nhân. Thông tin xác thực và đối số xác thực sẽ được ẩn đi. Bằng chứng bắt buộc phải phù hợp; phạm vi phương tiện không đầy đủ, đối số công cụ ẩn hoặc thiếu giới hạn model sẽ khiến việc duyệt không khả dụng. Việc duyệt không khả dụng vẫn giữ nguyên các kiểm tra ứng dụng thông thường; hành động bị từ chối trước đó vẫn bị chặn.

Kế thừa sử dụng model và thông tin xác thực thực sự trả lời, bao gồm định tuyến cá nhân, luân chuyển khóa, ghi đè và dự phòng. Người duyệt được ghim sử dụng thông tin đăng ký và khóa nhà cung cấp đã lưu cho máy chủ hoặc DM đó. Nhà cung cấp của nó có chính sách bảo mật riêng. Việc chọn người duyệt ghim sẽ không làm thay đổi nhà cung cấp phản hồi chính. Các câu trả lời đang chờ xử lý và các gói sửa lỗi chỉ tồn tại trong lượt đó. Chỉ các cuộc đối thoại được Discord chấp nhận mới đi vào bộ nhớ cuộc trò chuyện; việc tính toán token bao gồm các lần thử thực tế không thành công khi nhà cung cấp báo cáo việc sử dụng. Chẩn đoán chứa siêu dữ liệu và số lượng, không có bản nháp, bằng chứng, bản sửa lỗi, nội dung phản hồi của nhà cung cấp hoặc khóa.

Xuất cấu hình bao gồm các cài đặt này mà không có khóa API hoặc token xác thực MCP. Nhập cấu hình chỉ giữ nguyên các tham chiếu model và trình kiểm tra khi chúng khả dụng cho máy chủ hoặc DM nhận. Hãy đăng ký một mục tương đương cục bộ hoặc xóa các lựa chọn không khả dụng trước khi nhập. Đặt lại cấu hình máy chủ sẽ khôi phục về trạng thái Tắt, kế thừa người duyệt, không có model Quyết định, prompt mặc định và không có trình kiểm tra.

## Xuất dữ liệu của bạn

Các bản xuất cài đặt và bộ nhớ được gửi tới DM của bạn dưới dạng tệp JSON, để DM của bạn giữ một bản sao có thể khôi phục
sau này. Nếu TomoriBot không thể gửi DM cho bạn, tệp sẽ được đính kèm trong câu trả lời riêng tư; hãy lưu lại trước khi
câu trả lời biến mất:

- `/export config`: giá trị cấu hình máy chủ (không bao gồm khóa và thông tin xác thực API).
- `/export personal config`: cài đặt hồ sơ cá nhân (quyền riêng tư, thẻ xuất hiện, đặt tên).
- `/export memories`: bộ nhớ máy chủ, trong phạm vi persona chính, một persona hoặc tất cả các persona. Giới hạn kênh không được xuất, do đó bộ nhớ đã nhập sẽ áp dụng trong mọi kênh cho đến khi bạn chọn lại kênh.
- `/export personal memories`: ký ức cá nhân, có phạm vi toàn cầu hoặc từng cá nhân.

`/persona export` dùng để chia sẻ, nên lệnh sẽ đăng định nghĩa persona, bao gồm cả
lorebook của persona, ngay trong kênh thay vì gửi vào DM của bạn. Chọn `Thẻ TomoriBot` hoặc `JSON thuần` để
giữ lại toàn bộ cài đặt persona. `PNG tương thích SillyTavern` bao gồm avatar và các trường nhân vật
được hỗ trợ, loại trừ các cài đặt riêng của TomoriBot và giới hạn kênh của lorebook.

Trong máy chủ, `/persona export` yêu cầu `Quản lý máy chủ` trừ khi người quản lý bật `Xuất persona`
trong `/moderation` > `Quyền thành viên` > `Sửa quyền hạn`. Quy tắc này áp dụng cho mọi định dạng. Lời từ chối được gửi
riêng tư; bản xuất thành công luôn được đăng công khai. `Xuất sprite` khả dụng cho người quản lý máy chủ
thông qua `/config`. Cài đặt máy chủ không ảnh hưởng đến việc xuất trong DM.

Hãy chọn `Gói TomoriBot` để nhận tệp ZIP gồm avatar, sprite, ảnh tham chiếu nhân vật, cài đặt persona,
âm thanh giọng tham chiếu đã được gán và bản chép lời, cùng các liên kết biểu cảm tùy chỉnh có
`Quyền truy cập của persona` bao gồm persona này (các tệp biểu cảm đã tải lên vẫn ở lại trên máy chủ).
Việc nhập tệp ZIP vào một máy chủ sẽ thêm các liên kết đó và giới hạn chỉ cho persona đã nhập. Mọi
thứ này đều được chia sẻ công khai cùng tệp ZIP, nên thành viên có thể xuất persona cũng có thể đăng
mẫu giọng. ID giọng của nhà cung cấp và thông tin xác thực bị loại trừ. Nhập tệp ZIP bằng
`/persona import` để khôi phục persona và phương tiện đi kèm trong một lần tải lên.

Bản xuất dạng gói tối ưu hóa bản sao hình ảnh và có thể giảm độ phân giải để vừa với giới hạn từng ảnh;
ảnh gốc được lưu trữ vẫn giữ nguyên. Gói vượt quá giới hạn dung lượng tải lên hoặc nhập sẽ bị từ chối
mà không bỏ bớt tài nguyên. Nếu điều đó xảy ra, hãy gán một mẫu giọng ngắn hơn hoặc dùng thẻ PNG và `Xuất sprite`
riêng. Hãy giữ lại tệp ZIP nếu quá trình nhập báo lỗi khôi phục phương tiện: cài đặt persona có thể
đã được lưu, và alter vừa nhập phải được xóa trước khi thử lại.

Phương tiện biểu thức đã tải lên được lưu trữ trên máy chủ lưu trữ và nằm ngoài các bản xuất JSON này. Người self-hosting phải sao lưu cơ sở dữ liệu lưu trữ và nội dung đa phương tiện cùng nhau; xem [sao lưu phương tiện tùy chỉnh](/self-hosting/maintenance/#database-backups-and-recovery-keys).

## Nhập dữ liệu của bạn

Đính kèm tệp đã xuất để khôi phục tệp đó:

- `/import config`: cấu hình máy chủ (yêu cầu Quản lý máy chủ). Chọn phần nào để áp dụng.
- `/import personal config`: cài đặt cá nhân. Chọn những phần được phát hiện để áp dụng.
- `/import memories`: bộ nhớ máy chủ (yêu cầu Quản lý máy chủ). Hợp nhất hoặc thay thế và ánh xạ các cá tính.
- `/import personal memories`: ký ức cá nhân. Hợp nhất hoặc thay thế và ánh xạ các cá tính.
- `/persona import`: khôi phục persona. Đồng thời nhập thẻ SillyTavern PNG, thẻ JSON và kho lưu trữ `.charx` (xem [Hỗ trợ SillyTavern](/vi/features/integrations/sillytavern-support/)).

## Xóa dữ liệu của bạn

Những hành động này sẽ xóa vĩnh viễn hoặc đặt lại dữ liệu đã lưu trữ:

- `/personal memories`: quản lý hoặc xóa ký ức cá nhân.
- `/memories`: quản lý hoặc xóa bộ nhớ máy chủ, tài liệu và lorebook. Tài liệu và lorebook
  yêu cầu `Quản lý máy chủ`. Khi tính năng thành viên dạy bộ nhớ được bật, các thành viên có thể xem, chỉnh sửa hoặc xóa
  bộ nhớ máy chủ của chính mình. Khi bị tắt, việc xem và quản lý bộ nhớ máy chủ yêu cầu `Quản lý máy chủ`.
- `/personal nuke` xóa vĩnh viễn dữ liệu cá nhân của bạn trên mọi máy chủ và toàn bộ thiết lập
  trong DM, gồm persona, bộ nhớ, tài liệu, prompt, cài đặt và khóa đã lưu. Chạy `/setup` để
  trò chuyện lại trong DM. Máy chủ vẫn giữ những gì bạn đã dạy cho bộ nhớ máy chủ và tài liệu
  bạn đã tải lên, nhưng sẽ gỡ tên bạn khỏi các mục đó.
- `/nuke`: xóa sạch dữ liệu máy chủ, bao gồm biểu cảm tùy chỉnh và quy tắc truy cập persona. Đặt `preserve_personas: true` để giữ lại persona trong khi xóa các biểu cảm và phương tiện tùy chỉnh. Cài đặt máy chủ sau đó sẽ trở về mặc định, và bạn phải thêm lại nhà cung cấp cùng khóa API.
- `/reset config`: khôi phục cấu hình máy chủ về mặc định cơ sở dữ liệu.
  - **Bảo tồn**: gán model đang hoạt động, khóa API, endpoint tùy chỉnh, cá tính, bộ nhớ máy chủ và tích hợp.
  - **Xóa**: ghi đè kênh, quy tắc tự động kích hoạt, danh sách đen của người dùng và danh sách trắng của kênh.
  - Yêu cầu quyền Quản lý máy chủ trong máy chủ; cũng có sẵn trong DM.
- `/reset personal config`: khôi phục cài đặt hồ sơ cá nhân và tiêu điểm kênh về mặc định.
  - **Bảo tồn**: danh tính người dùng, ký ức cá nhân, khóa API của nhà cung cấp đã lưu, endpoint tùy chỉnh và tác vụ đã lên lịch.
  - **Xóa**: ghi đè biệt hiệu, thẻ xuất hiện, đại từ, kiểu xưng hô và tiêu điểm kênh.
  - Có sẵn cho tất cả người dùng trong máy chủ và DM.

Để biết chính xác các bảng cơ sở dữ liệu và danh sách cột được giữ nguyên, hãy xem [kiến trúc lược đồ cơ sở dữ liệu](/en/architecture/subsystems/database-schema/#reset-domain-classifications).

## Từ chối tham gia

- `/personal config`: kiểm soát mức hiển thị của bạn, đến mức ẩn hoàn toàn (không tham gia vào ngữ cảnh bộ nhớ), và tắt [Persona tag bạn](/features/chatting-personality/natural-nudges/#ping-user), những gợi ý nhàn rỗi mà persona tag bạn để bắt đầu cuộc trò chuyện.
- `/config` > `Plugin` > `Công cụ khả dụng`: người quản lý máy chủ có thể tắt `Tự học` để bot không tự lưu bộ nhớ nữa.

Xem [Bộ nhớ](/features/knowledge/memory/long-term-memory/) để biết cách quản lý bộ nhớ hàng ngày.
