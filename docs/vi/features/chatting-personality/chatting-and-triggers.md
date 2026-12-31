---
title: "Trò chuyện & từ kích hoạt"
sidebar:
  order: 1
---

TomoriBot phản hồi khi được triệu tập.

## Cách kích hoạt bot
<!-- anchor: how-to-trigger-her -->

Theo mặc định, cô ấy sẽ trả lời khi bạn:

- **Đề cập đến cô ấy**: `@TomoriBot`
- **Trả lời** với `@ ON` tới tin nhắn từ tài khoản bot, hoặc trả lời tin nhắn webhook của một persona
- **Sử dụng từ kích hoạt**: mọi từ kích hoạt đã đăng ký ở bất kỳ đâu trong tin nhắn
- **Sử dụng `/respond`**: yêu cầu phản hồi theo cách thủ công
- **Sử dụng `/skill`** để chạy một prompt đã lưu của máy chủ

Việc trả lời với `@ OFF` chỉ giữ cho cô ấy im lặng đối với tin nhắn từ tài khoản bot. Các persona alter và bài đăng sprite được gửi qua webhook, và Discord không cung cấp cài đặt `@ ON`/`@ OFF` cho tin nhắn webhook, nên mọi lượt trả lời tới các tin nhắn đó đều kích hoạt persona tương ứng. Hãy bắt đầu câu trả lời bằng `!` để trả lời mà không kích hoạt ai.

Trong DM, hãy gửi tin nhắn trực tiếp mà không cần bất kỳ từ kích hoạt hoặc đề cập nào.

### Điều khiển phản hồi

Người quản lý máy chủ có thể bật thử lại và tiếp tục trong `/config` > `Hành vi` > `Hành vi kích hoạt` > `Điều khiển phản hồi`. Thành viên đã kích hoạt phản hồi có thể dùng một trong hai thao tác này. Tin nhắn mới trong kênh sẽ ẩn hàng nút bên dưới phản hồi. Nếu các tin nhắn đó bị xóa khiến chính phản hồi đó lại nằm ở cuối cùng, hàng nút sẽ xuất hiện trở lại. Một lượt thử lại hoặc tiếp tục được chấp nhận, phản hồi mới hơn của persona hoặc `/refresh` sẽ vô hiệu hóa vĩnh viễn hàng nút đó.

- `↻` thử lại toàn bộ phản hồi bằng cách xóa nó đi và yêu cầu chính persona đó trả lời lại. Bot cần quyền `Quản lý tin nhắn` để xóa các phản hồi được gửi bằng tài khoản của chính bot.
- `→` yêu cầu chính persona đó tiếp tục trong một tin nhắn mới.
- `Đã dùng dự phòng` hiển thị model nào đã trả lời và lý do các lần thử trước đó thất bại. Bất kỳ ai nhìn thấy hàng nút đều có thể mở xem chi tiết và hàng nút vẫn hiển thị. Thành viên có quyền `Quản lý máy chủ` cũng xem được lỗi đầy đủ từ từng model máy chủ đã thất bại, và chỉ bạn mới xem được lỗi đầy đủ từ nhà cung cấp cá nhân của bạn. Nút này vẫn có thể xuất hiện ngay cả khi thử lại và tiếp tục đang tắt.

### Dừng phản hồi

Trong khi bot đang trả lời bạn, hãy gửi một tin nhắn chỉ chứa cụm từ dừng như `stop`, `wait`, `that's enough` hoặc `もういいよ`. Bạn có thể thêm tên hoặc nhắc đến bot, chẳng hạn `Tomori, stop`. Bot dừng mà không trả lời và xóa các phản hồi đang chờ trong kênh, giống như `/kill`. Nếu đang tạo hình ảnh, video hoặc tin nhắn thoại, bot sẽ đăng cùng thông báo tính phí như `/kill`. Chỉ thành viên đang được trả lời mới có thể dừng bot theo cách này.

Tin nhắn dài hơn như `wait, I meant tomorrow` không dừng bot. Bot coi đó là một phần của cuộc trò chuyện và trả lời dựa trên nội dung đó. Tin nhắn chuyển tiếp qua Matrix hoặc bot proxy như PluralKit không thể dừng phản hồi; hãy dùng `/kill`.

### Quản lý từ kích hoạt
<!-- anchor: managing-trigger-words -->

Người quản lý máy chủ dùng `/config` > `Persona` > `Từ kích hoạt` để thêm hoặc xóa từ kích hoạt cho một persona. Mục `Giới hạn truy cập` hiển thị những kênh và vai trò nào có thể kích hoạt persona đang chọn.
Bạn có thể đổi các giới hạn đó trong `/config` > `Hành vi` > [Quyền kích hoạt](/features/setup-administration/server-moderation/#trigger-access).

Mỗi từ kích hoạt chỉ thuộc về một persona trong máy chủ. Alter có thể dùng từ kích hoạt mặc định như `tomori` nếu chưa persona nào khác dùng từ đó.

Nếu bạn chỉ thay đổi từ kích hoạt, persona vẫn nhận được các bản cập nhật về nhân vật từ preset. Máy chủ giữ nguyên danh sách bạn đã lưu, kể cả khi bạn xóa hết các từ hoặc preset thay đổi từ kích hoạt.

## Kỹ năng của máy chủ
<!-- anchor: server-skills -->

Bất kỳ ai trong máy chủ đều có thể dùng `/skill`. Chọn một kỹ năng, có thể chọn thêm persona và nhập `input` nếu bạn muốn đưa chủ đề hoặc đoạn văn bản cho kỹ năng đó. Ví dụ, hãy thử `/skill skill:Ý kiến trái chiều input:dứa trên pizza` với hai persona khác nhau. Kỹ năng sẽ định hướng một phản hồi công khai trong kênh hiện tại. Các quy tắc kênh, giới hạn persona, cooldown và hạn mức đều áp dụng giống như với `/respond`.

Theo mặc định, mọi người trong kênh đều thấy thông báo khi có ai đó chạy `/respond` hoặc `/skill`. Trong `/config`, mở **Hành vi** > **Hành vi thông báo** > **Sửa hiển thị thông báo** rồi bỏ chọn **Thông báo /respond và /skill** để chỉ hiển thị thông báo cho người chạy lệnh. Phản hồi của persona vẫn hiển thị công khai. Khi một persona tự chọn kỹ năng, sẽ không có thông báo bắt đầu riêng.

Các máy chủ mới có sẵn **Kể mình nghe với**, **Giải thích cho bé năm tuổi**, **Thử phản biện** và **Kiểm chứng thông tin**. Bạn có thể sửa hoặc xóa bất kỳ kỹ năng nào trong số này.

Nếu có quyền `Quản lý máy chủ`, bạn có thể mở `/skills manage` để xem trước các prompt đã lưu và quản lý tối đa 50 kỹ năng, kể cả các kỹ năng có sẵn.

- Chọn `+ Thêm kỹ năng` trong menu, đặt tên không trùng với tên kỹ năng khác rồi nhập prompt. Ví dụ, đặt tên là **Biên dịch viên** và nhập `Dịch {input} sang tiếng Anh. Giữ nguyên giọng điệu của bản gốc.` Khi chạy `/skill skill:Biên dịch viên input:bonjour`, từ `bonjour` sẽ được điền vào vị trí bạn viết `{input}`. Nếu bạn bỏ qua phần nhập, phần `{input}` sẽ để trống. Nếu prompt không có `{input}`, nội dung nhập sẽ được thêm vào sau prompt.
- Để trống `Khi nào nên dùng` nếu bạn chỉ muốn chạy kỹ năng theo cách thủ công. Để persona có thể tự chọn kỹ năng khi trả lời, hãy điền vào mục này, chẳng hạn `Khi có người nhờ dịch sang tiếng Anh.` Tính năng này cần một model có bật công cụ. [Chế độ công cụ có chủ ý](/features/capabilities/tools-and-extensions/deliberate-tool-mode/) có thể giới hạn thêm thời điểm công cụ khả dụng. Mỗi phản hồi có thể dùng một kỹ năng.
- Khi bạn chọn `Xóa kỹ năng`, bot sẽ yêu cầu bạn xác nhận trước khi xóa kỹ năng đã chọn cho cả máy chủ. Để khôi phục sau này, bạn cần có tệp xuất cấu hình chứa kỹ năng đó.

Mỗi prompt và nội dung nhập đều có thể dài tối đa 2.000 ký tự. Nếu bạn lặp lại `{input}`, prompt sau khi điền phải nằm trong giới hạn 4.000 ký tự. Đừng đưa thông tin bí mật vào kỹ năng và nội dung nhập. Model sẽ nhận được các hướng dẫn này và có thể đưa chúng vào phản hồi.

## Biểu cảm & cảm xúc phản hồi
<!-- anchor: expressions--reactions -->

Khi trả lời, cô ấy có thể sử dụng biểu tượng cảm xúc, sticker và phản ứng biểu tượng cảm xúc tùy chỉnh của máy chủ:

- Biểu tượng cảm xúc tùy chỉnh xuất hiện tự nhiên trong cuộc trò chuyện với cú pháp `:name:`.
- Cô ấy có thể gửi một sticker cho mỗi câu trả lời dưới dạng tin nhắn riêng trước, giữa hoặc sau tin nhắn của mình.
- Người quản lý máy chủ có thể thêm [biểu thức tùy chỉnh](/vi/features/chatting-personality/behavior-tweaking/#expressions) với `/expressions manage`: ảnh GIF phản ứng, hình ảnh đùa hoặc liên kết đến bất kỳ trang web nào.
- Chạy `/expressions initialize` để cô ấy biết khi nào biểu tượng cảm xúc và sticker của máy chủ phù hợp.

## Kênh nhập vai
<!-- anchor: roleplay-channels -->

Các kênh nhập vai sẽ loại bỏ các thông báo về biểu tượng cảm xúc và sticker tùy chỉnh trong phản hồi của cô ấy. Thành viên cũng có thể sử dụng `/tool delete turn` trong các kênh nhập vai để xóa lượt mới nhất của cô ấy mà không cần có quyền Quản lý Máy chủ.

Định cấu hình các kênh nhập vai trong `/config` > `Kênh` > Quy tắc kênh.

## Nhận biết ngữ cảnh xung quanh

Bất cứ khi nào cô ấy trả lời, cô ấy sẽ nhận được ngữ cảnh mô tả ở đâu và khi nào cuộc trò chuyện đang diễn ra:

- **Vị trí**: tên máy chủ, tên kênh hoặc cuộc trò chuyện có phải là Tin nhắn trực tiếp hay không.
- **Thời gian**: giờ địa phương của máy chủ và thời gian trong ngày từ `/config` > `Hành vi` > `Hành vi chung`, cộng với đồng hồ địa phương cho người dùng đặt múi giờ trong `/personal config`.
- **Người tham gia**: hiển thị tên, thẻ đề cập, thẻ xuất hiện và lời nhắc đang chờ xử lý.
- **Hoạt động Discord**: nội dung người tham gia hiện đang phát, phát trực tuyến, nghe (chẳng hạn như các bản nhạc trên Spotify) hoặc trạng thái tùy chỉnh của họ.

Trạng thái hoạt động yêu cầu mục đích `Guild Presences` của Discord và tôn trọng quyền riêng tư của người dùng (`/personal config`). Người dùng nâng cao cài đặt quyền riêng tư của họ sẽ không được đưa vào ngữ cảnh hiện diện.

## Tự động kích hoạt (Trò chuyện rảnh tay)

Tính năng tự động kích hoạt cho phép TomoriBot tham gia các cuộc trò chuyện mà không được đề cập trực tiếp:

- `/config` > `Kênh` > Tự động kích hoạt (hoặc `/server autotrigger channels`): chọn các kênh mà cô ấy phản hồi một cách tự động.
- `/config` > `Kênh` > Tự động kích hoạt (hoặc `/server autotrigger threshold`): đặt số lượng tin nhắn phải tích lũy trước khi cô ấy tham gia trò chuyện.
- `/config` > `Hành vi` > Hành vi kích hoạt: định cấu hình trình kích hoạt ngẫu nhiên dựa trên bộ đếm thời gian cho một kênh.

Sử dụng tính năng tự động kích hoạt trong các kênh thông thường chuyên dụng mà bạn muốn bot tham gia một cách tự nhiên.

## Chế độ kích hoạt có chủ đích
<!-- anchor: deliberate-trigger-mode -->

Nếu tên của một persona được sử dụng thường xuyên trong cuộc trò chuyện thông thường, những từ kích hoạt đơn giản có thể vô tình kích hoạt cô ấy. Chế độ kích hoạt có chủ ý (DTM) ngăn chặn việc vô tình kích hoạt bằng cách bỏ qua các từ kích hoạt không được trang trí.

Khi DTM hoạt động:

- `@{trigger}` (từ kích hoạt có tiền tố `@`) kích hoạt phản hồi
- Discord đề cập đến `@TomoriBot` vẫn kích hoạt phản hồi
- [Các lượt trả lời kích hoạt được cô ấy](#how-to-trigger-her) vẫn hoạt động
- `/respond` vẫn hoạt động
- Những từ kích hoạt đơn giản không có `@` không còn kích hoạt cô ấy nữa

### Kiểm soát máy chủ và cá nhân

- `/server dtm`: người quản lý máy chủ chuyển đổi mặc định của máy chủ.
- `/personal config`: từng thành viên ghi đè cài đặt cho tin nhắn của riêng họ:
  - `off`: luôn cho phép các từ kích hoạt đơn giản
  - `follow`: làm theo cài đặt máy chủ
  - `on`: luôn yêu cầu lời gọi có chủ ý

Trong `/help`, chọn `Hành vi`, sau đó là `Chế độ kích hoạt có chủ đích` để xem bản tóm tắt Discord.

:::note
Chế độ kích hoạt có chủ ý (trang này) kiểm soát thời điểm cô ấy trả lời. Chế độ công cụ có chủ ý kiểm soát những công cụ nào được hiển thị cho model trong một lượt. Cả hai đều được viết tắt là "DTM" trong Discord; xem [Công cụ & tiện ích mở rộng](/features/capabilities/tools-and-extensions/deliberate-tool-mode/).
:::
