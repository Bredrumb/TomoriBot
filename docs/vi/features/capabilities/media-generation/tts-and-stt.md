---
title: "Giọng nói: TTS & STT"
sidebar:
  order: 3
---

TomoriBot có thể trò chuyện trong kênh thoại máy chủ, gửi tin nhắn thoại và phiên âm tệp âm thanh. Chuyển văn bản thành giọng nói (TTS) cho persona giọng nói; chuyển giọng nói thành văn bản (STT) biến âm thanh của bạn thành lời để persona trả lời.

## Trò chuyện trong kênh thoại
<!-- anchor: talk-in-a-voice-channel -->

Nếu persona bắt đầu lặp lại hoặc trả lời bất thường, bất kỳ ai trong cuộc gọi đều có thể dùng `/voice refresh`. Cô ấy quên hội thoại trước đó, kể cả lời chào đầu tiên, và đợi bạn nói hoặc gõ tiếp. Lệnh cũng xóa bộ nhớ ngắn hạn của kênh thoại, kể cả các cuộc trao đổi mà kênh văn bản khác có thể nhớ lại. Xác nhận xuất hiện công khai tại nơi bạn chạy lệnh.

Danh sách chặn của máy chủ áp dụng cho cả `/voice refresh` và `/voice leave`, kể cả với người điều hành.

### Trò chuyện riêng với Gemini Live

Vào kênh thoại một mình và chọn `Live (Gemini, một người nói)` trong `/voice join`. Gemini nghe micrô và trả lời bằng giọng persona chính. Bot cần bật `Tin nhắn thoại và trò chuyện thoại` cùng quyền xem, kết nối, nói và gửi tin nhắn trong kênh. Đợi thông báo đang nghe trước khi nói. Bạn có thể ngắt lời hoặc gõ bằng `/voice say`.

Bật Google làm nhà cung cấp văn bản cá nhân để dùng khóa Gemini Developer API của bạn. Có thể dùng khóa Google của máy chủ để trả phí nếu cả cài đặt máy chủ và cài đặt cá nhân đều cho phép. Dự án Google thanh toán cho cuộc gọi cần có quyền truy cập Gemini Live 1. Để chọn preset cho persona, mở `/config` > `Persona` > `Giọng nói` > `Giọng Live` rồi bấm `Chọn giọng Live`. Để trống tên để dùng giọng mặc định của Google.

Hội thoại mẫu của persona hướng dẫn mọi câu trả lời trong Live, dù bạn nói hay gõ. Gemini tính các ví dụ vào chi phí mỗi lượt. Xếp các ví dụ bạn thích lên đầu để chúng nằm trong giới hạn 8.000 ký tự. Nếu chỉnh sửa trong lúc gọi, hãy chạy `/voice refresh` để tải thay đổi và xóa hội thoại trước đó.

Live cũng dùng bộ nhớ máy chủ của persona và bộ nhớ cá nhân mà bạn cho phép sử dụng. Gemini tính cả các bộ nhớ này vào chi phí mỗi lượt. Bộ nhớ lưu trong cuộc gọi sẽ được tải sau khi chạy `/voice refresh` hoặc bắt đầu cuộc gọi mới.

Khi đã bật công cụ, bạn có thể nhờ Gemini tìm trên web, đọc URL, đặt lời nhắc, đọc tin nhắn gần đây trong kênh Discord, đăng tin vào kênh hoặc ngắt máy. Cài đặt công cụ của máy chủ và quyền Discord vẫn áp dụng. `Chế độ công cụ có chủ đích` nhận ra cụm từ kích hoạt dù bạn nói hay gõ bằng `/voice say`. Sau khi Gemini đọc kênh riêng tư, dùng `/voice refresh` để xóa hội thoại đó trước khi nhờ đăng tin ở nơi khác.

Live giữ hội thoại trên kết nối. Khi bật `Bản chép lời nói`, lời bạn nói và phần câu trả lời bạn đã nghe sẽ xuất hiện trong phần trò chuyện của kênh thoại. TomoriBot có thể lưu bộ nhớ dài hạn từ cuộc gọi nếu model văn bản dùng cho cuộc gọi có cùng cách thanh toán với Live, chẳng hạn cả hai đều dùng khóa cá nhân. Dùng `/voice leave` để kết thúc. Cuộc gọi cũng kết thúc khi bạn rời đi, người khác tham gia hoặc bot chuyển kênh.

Để lấy báo cáo độ trễ, cấp cho bot quyền `Đính kèm tệp` trong kênh thoại rồi chạy `/voice join mode:Live diagnostics:True`. Khi cuộc gọi kết thúc, tìm `voice-latency.md` trong phần trò chuyện của kênh. So sánh độ trễ sau gói micrô cuối, thời gian chờ âm thanh đầu tiên từ Gemini và thời điểm bot gửi gói trả lời đầu tiên đến Discord. Báo cáo cũng ghi thời gian đệm âm thanh, các lần ngắt lời và số token Gemini trả về. Chỉ ứng dụng Discord đang nghe mới đo được lúc loa phát từ đầu tiên.

### Thiết lập máy chủ

Cuộc gọi Mặc định và Tối giản dùng các model riêng để phiên âm, trả lời và nói.

1. Trong `/providers`, thêm thông tin xác thực hoặc endpoint cần dùng. Trong `/config` > `Model` > `Chuyển đổi model`, chọn model trả lời, model `Chuyển giọng nói thành văn bản` hiểu ngôn ngữ của bạn và model `TTS (Thiết kế giọng đọc)` hoặc `TTS (Sao chép giọng đọc)` tương thích. Có thể kết hợp dịch vụ hosted và cục bộ.
2. Trong `/config` > `Persona` > `Giọng nói`, chọn persona chính và lưu mô tả, mẫu tham chiếu hoặc tên giọng phù hợp với model. Persona chính trả lời theo cài đặt model thông thường, kể cả tùy chỉnh của persona.
3. Trong `/config` > `Plugin` > `Công cụ khả dụng`, bật `Tin nhắn thoại và trò chuyện thoại`. Cài đặt này cho phép cả tin nhắn thoại lẫn cuộc gọi.
4. Cấp cho bot quyền `Xem kênh`, `Kết nối`, `Nói` và `Gửi tin nhắn` trong kênh thoại. Để có bản chép lời, cấp thêm `Quản lý webhook`.

Thành viên có thể thêm nhà cung cấp cá nhân hỗ trợ trong `/personal providers` và chọn model trong `/personal config` > `Model`. TomoriBot kiểm tra model và khóa mỗi người nói có thể dùng. Nếu máy chủ yêu cầu khóa cá nhân, hãy thiết lập model cá nhân cần thiết trước khi tham gia. Khi máy chủ cho phép dùng khóa của mình, lỗi cá nhân có thể chuyển sang dự phòng theo cài đặt cá nhân.

### Bắt đầu, chuyển hoặc kết thúc cuộc gọi

Chọn `Mặc định (chậm hơn nhưng có thể tìm kiếm web, v.v.)` hoặc `Tối giản (nhanh hơn nhưng không có công cụ)` trong `/voice join`. Dùng `channel` để gọi TomoriBot vào kênh thoại ngay cả khi bạn chưa vào cuộc gọi. Nếu bỏ trống `channel`, hãy ở lại kênh thoại hiện tại cho đến khi bot sẵn sàng. Khi kênh đích không có người nghe, TomoriBot bỏ qua lời chào đầu cuộc gọi. Phản hồi riêng tư liệt kê các vấn đề cần sửa. Việc chuẩn bị các mô hình trả lời, phiên âm và giọng nói có thể dùng hạn mức hoặc tín dụng của nhà cung cấp. Phản hồi cho biết khi nào bot sẵn sàng và cuộc gọi có dùng bản chép lời, chế độ tối giản hay chẩn đoán độ trễ không.

Nếu mời TomoriBot vào kênh thoại khi dùng quyền riêng tư `Không`, lời chào đầu tiên có thể nhắc đến hoạt động Discord hai người cùng thấy, như bài Spotify hiện tại. Cô ấy kiểm tra một lần khi bạn bắt đầu cuộc gọi.

Khi chỉ có bạn và TomoriBot, cứ nói chuyện bình thường. Cô ấy có thể bắt đầu trả lời khi bạn ngừng một lát. Nếu cần thêm thời gian, hãy nói "hold on" hoặc "ちょっと待って".

Trong nhóm, hãy gọi tên persona ở đầu hoặc cuối câu hỏi. Thử nói "Mirri, what do you think?" hoặc "ミリちゃん、どう思う？" Bạn có khoảng sáu giây để nói tiếp sau câu trả lời, hoặc tám giây nếu cô ấy vừa đặt câu hỏi. Hãy gọi tên lần nữa nếu cô ấy bỏ lỡ câu hỏi tiếp theo hoặc nếu bạn muốn cô ấy dùng công cụ. Cô ấy có thể dựa vào cuộc trò chuyện giữa những người khác để hiểu ngữ cảnh dù đang im lặng. Người tắt micrô vẫn được tính vào nhóm, còn người tắt âm thanh thì không.

Trong cuộc gọi Mặc định và Tối giản, persona có thể bắt chuyện khi mọi người im lặng. Ai cũng có thể trả lời ngay mà không cần gọi tên. Cô ấy đợi lâu hơn trong nhóm và khi cuộc gọi kéo dài. Sau một cuộc trao đổi sôi nổi, cô ấy có thể lên tiếng sớm hơn để tiếp tục chủ đề. Nếu không ai đáp, cô ấy đợi có người nói rồi mới thử lại. Hãy nói "be quiet" để tạm dừng tính năng tự bắt chuyện cho đến khi bạn gọi cô ấy lần nữa.

Đặt `nudges:false` trong `/voice join` để tắt tính năng tự bắt chuyện cho cuộc gọi. Khi chuyển kênh, cài đặt được giữ nếu bạn không đổi. Lời chào và lời nhắc vẫn hoạt động. [`Độ hoạt ngôn`](/features/chatting-personality/natural-nudges/) ảnh hưởng đến thời gian chờ và tần suất persona bắt chuyện. Chọn `Im lặng` để persona không tự bắt chuyện. Tính năng này có thể dùng credit văn bản và giọng nói của người nói đủ điều kiện gần nhất hoặc một người nghe khác. Lời bắt chuyện xuất hiện trong phần trò chuyện của kênh thoại khi bật `Bản chép lời nói`.

Bạn cũng có thể gõ bằng `/voice say` ngay trong cuộc gọi để nói với bot đã chọn. Khi bot bận, yêu cầu đủ điều kiện mới nhất sẽ chờ. Quy tắc kênh và danh sách chặn của máy chủ vẫn áp dụng.

Để mời hai tài khoản TomoriBot, chạy `/voice join` cho mỗi bot và chọn tài khoản còn lại trong `whitelist_bot`. Chọn chế độ Mặc định hoặc Tối giản. Đặt tên khác nhau để gọi riêng từng bot. Mỗi bot có thể trả lời bot kia tối đa bốn lần trước khi đợi bạn nói. Chúng có thể đáp lại ngắn khi bot kia đang nói. Hãy nói "guys, stop" hoặc "二人とも待って" để tạm dừng. Gọi tên một bot để hỏi hoặc nói "go on" để chúng tiếp tục. Hai bot tự quyết định khi nào lên tiếng nên đôi lúc chúng có thể nói chồng lên nhau hoặc bỏ lỡ tín hiệu.

Persona chào khi có người mới tham gia. Nếu ai đó rời kênh trong lúc mọi người đang nói, cô ấy nhận được thông tin ở lượt tiếp theo. Nếu cuộc gọi đang yên lặng, cô ấy có thể nói gì đó với những người còn lại. Bạn vẫn có thể ngắt lời như thường.

Nếu ai trong phòng dùng quyền riêng tư `Đầy đủ`, TomoriBot từ chối cuộc gọi; nếu người đó tham gia cuộc gọi đang diễn ra, bot rời đi. Người dùng quyền riêng tư `Một phần` có thể tham gia. Hãy rời kênh thoại trước khi đổi mức riêng tư trong `/personal config`.

`Bản chép lời nói` mặc định tắt trong `/config` > `Hành vi` > `Hành vi thông báo`. Tắt cài đặt sẽ dừng bản chép lời và phản hồi văn bản mới trong cuộc gọi. Nếu phòng bắt đầu khi tính năng tắt, hãy bắt đầu cuộc gọi mới hoặc chuyển kênh sau khi bật. Persona trả lời bằng giọng dựa trên hội thoại gần đây, mặc định sáu lượt nói. Người quản lý máy chủ có thể thay đổi trong `/config` > `Model` > `Tham số & Giọng đọc TTS`.

Khi nghe được cuộc gọi, hãy nhắc persona chính, trả lời cô ấy hoặc dùng từ kích hoạt trong bất kỳ kênh văn bản hay thread nào của máy chủ. Cô ấy trả lời bằng giọng và có thể xem ảnh, video, GIF trong tin nhắn của bạn và tin nhắn bạn trả lời nếu model hỗ trợ. Cô ấy biết bạn gõ ở đâu. Ở chế độ Mặc định, cô ấy còn có thể dùng bài gần đây trong kênh đó khi mọi người trong cuộc gọi đều đọc được. Khi bật `Bản chép lời nói`, câu trả lời xuất hiện trong phần trò chuyện kênh thoại trừ khi dùng lịch sử kênh bị hạn chế. Nếu không phát được, cô ấy trả lời trong kênh ban đầu. Người ngoài cuộc gọi vẫn có thể trò chuyện bằng văn bản; cô ấy có thể nói mình đang gọi mà không nêu tên phòng riêng tư hoặc người tham gia.

Khi không ở trong kênh thoại nào của máy chủ, bạn có thể nhờ persona chính chuyển lời vào cuộc gọi. Ví dụ, hãy nhắn "Mirri, nói với mọi người trong cuộc gọi là bữa tối đã sẵn sàng." Cô ấy nhận được yêu cầu, tên hiển thị của bạn và tên kênh gửi nếu đó là kênh công khai. Cô ấy dựa vào hội thoại trong cuộc gọi để chọn cách chuyển lời. Tính năng này hoạt động trong cuộc gọi Mặc định và Tối giản khi bật `Nhắn tin liên kênh` và máy chủ có thể trả phí cho câu trả lời bằng giọng nói. Bạn cần quyền tham gia và nói trong kênh. Nếu mọi người đang nói, cô ấy đợi đến lúc có khoảng lặng. Câu trả lời bằng văn bản cho biết cô ấy đã nói xong chưa.

Bạn có thể nhờ persona tìm thông tin khi máy chủ cho phép tìm web và model hỗ trợ công cụ. Cô ấy có thể tìm và đọc trang, đồng thời nói ngắn trong lúc tra cứu. Liên kết và trích dẫn có thể xuất hiện trong phản hồi văn bản. Thông báo tìm kiếm và đọc trang đến phần trò chuyện kênh thoại khi có bản chép lời; nếu không, chúng đến kênh nhật ký nếu đã thiết lập và quyền riêng tư cho phép.

Khi bật `Nhắn tin liên kênh`, bạn có thể nói vừa đăng ảnh mèo ở general. Persona có thể báo chờ rồi đọc tối đa 10 bài gần đây và phản ứng với ảnh hoặc video nếu model hỗ trợ. Nếu không nêu tên kênh, cô ấy có thể dùng bài mới nhất Discord còn lưu đệm. Nếu nhiều tên nghe giống nhau, cô ấy hỏi lại. Cô ấy chỉ đọc kênh riêng tư khi mọi người trong cuộc gọi đều đọc được, và giữ câu trả lời ngoài bản chép lời và bộ nhớ cuộc gọi. Hãy mở lại thread riêng tư đã lưu trữ trước khi tra cứu.

Bạn cũng có thể nhờ gửi lời chào đến general. Persona có thể đăng trong kênh công khai hoặc thread công khai đang hoạt động mà cả hai đều có quyền gửi tin. Việc này hoạt động khi tắt bản chép lời. Nói "general" cho tên như ┣-️💬general.

Hãy yêu cầu [lời nhắc hoặc tác vụ](/features/capabilities/scheduled-tasks/) trong cuộc gọi. Persona đọc khi đến giờ nếu cùng cuộc gọi vẫn diễn ra và bạn nghe được. Nếu chưa trả lời lời nhắc, cô ấy hỏi lại sau 10 giây; hãy nói hoặc dùng `/voice say` để dừng. Nếu bạn rời đi trước khi trả lời, lời nhắc được gửi đến phần trò chuyện của kênh thoại ban đầu.

TomoriBot có thể lưu các phản hồi đã nghe vào bộ nhớ ngắn hạn của kênh thoại ngay cả khi `Bản chép lời nói` tắt. Sau cuộc gọi, bot có thể lưu [bộ nhớ dài hạn](/features/knowledge/memory/long-term-memory/) nếu máy chủ cho phép tự động lưu. Xác nhận được gửi đến kênh nhật ký nếu đã thiết lập và quyền riêng tư của các phòng cho phép.

Dùng `/voice leave` để kết thúc. Để chuyển, chọn `channel` đích và `mode` trong `/voice join`. Khi bật công cụ thoại, bạn cũng có thể nhờ persona ngắt máy. Người đang tham gia có thể dùng các điều khiển này. Người điều hành có quyền `Di chuyển thành viên` trong kênh hiện tại hoặc `Quản lý máy chủ` có thể dùng chúng từ bên ngoài. Nếu đủ điều kiện chuyển, bot mang theo hội thoại gần đây sang kênh mới. Bot kiểm tra các điều kiện tương tự khi người điều hành chuyển bot qua giao diện Discord. Ngắt kết nối bot qua Discord sẽ kết thúc cuộc gọi. Bản chép lời cũ ở lại kênh đã đăng. Nếu bạn gọi lại sau khi bot rời kênh hoặc khởi động lại, cuộc gọi có lịch sử mới. Nếu chuyển bằng lệnh thất bại, TomoriBot thử quay về kênh ban đầu và báo kết quả trong phản hồi riêng tư.

Ở chế độ Mặc định, model hỗ trợ công cụ có thể dùng các công cụ đã bật như tìm web. Chế độ Tối giản bỏ qua công cụ và tìm kiếm tài liệu máy chủ. Cả hai dùng hội thoại cuộc gọi gần đây, bỏ qua hồ sơ Discord, danh sách lời nhắc đang chờ và bộ nhớ ngắn hạn đã lưu khi trả lời bằng giọng. Khi bạn nói hoặc kích hoạt phản hồi giọng từ văn bản, chỉ bộ nhớ cá nhân đủ điều kiện của bạn được dùng. Hội thoại mẫu hướng dẫn lời chào và câu thoại chuẩn bị sẵn; phản hồi bằng giọng dùng lịch sử cuộc gọi không kèm ví dụ. Prompt thoại không dùng phần thưởng và hình phạt đã lưu.

Ở cả hai chế độ, lời chào và phản hồi bằng giọng yêu cầu tắt suy nghĩ. Model bắt buộc suy nghĩ dùng mức thấp nhất; trò chuyện bằng văn bản vẫn dùng mức đã lưu.

Dùng `stay:true` khi tham gia ở chế độ Mặc định hoặc Tối giản để TomoriBot giữ kết nối sau khi mọi người rời đi. Khi chuyển kênh, cài đặt được giữ trừ khi bạn chỉ định lại `stay`. Với mặc định `stay:false`, TomoriBot tự rời sau năm phút khi kênh chỉ còn bot. Người im lặng hoặc tắt micrô vẫn được tính là người tham gia. Với cả hai giá trị của `stay`, TomoriBot có thể tiếp tục hội thoại sau khi mất mạng tạm thời nếu Discord vẫn hiển thị bot trong cùng kênh. Bot kiểm tra lại quyền riêng tư của mọi người trước khi nghe.

Dùng `/voice join diagnostics:true` để nhận báo cáo độ trễ. Cấp cho bot quyền `Đính kèm tệp` trong kênh thoại. Khi chuyển hoặc rời kênh, bot đăng một tệp Markdown trong kênh vừa rời, với tối đa 100 lượt gần đây. Báo cáo đo đến khi bot gửi gói trả lời đầu tiên, tính từ hai mốc là gói micrô cuối cùng và gói cuối trước chuỗi gói im lặng do Discord gửi. Dùng ứng dụng Discord đang nghe để đo lúc phát ra từ đầu tiên. Báo cáo chỉ ghi các chỉ số kỹ thuật như model, thông lượng và chế độ Tối giản. Chẩn đoán mặc định tắt cho mỗi cuộc gọi mới. Khi chuyển kênh, cài đặt được giữ trừ khi bạn chọn giá trị khác trong `/voice join`.

### Khắc phục cuộc gọi không bắt đầu hoặc không trả lời

- **Lệnh tham gia báo thiếu cài đặt:** làm theo cảnh báo riêng tư, kiểm tra phòng còn chỗ và cả bạn lẫn bot không bị máy chủ tắt micro.
- **Model lỗi hoặc hết thời gian khi khởi động nóng:** kiểm tra model, khóa, hạn mức hoặc credit. Với giọng tham chiếu, kiểm tra yêu cầu mẫu và bản chép lời của engine. Khởi động dịch vụ cục bộ, đợi sẵn sàng rồi thử lại. Thiết lập hoặc khởi động nóng thất bại vẫn giữ cuộc gọi đang hoạt động bình thường.
- **Gõ được nhưng micro không hoạt động:** dùng `/voice say`, kiểm tra Discord nhận micro, quyền riêng tư cho phép đầu vào thụ động và model STT hỗ trợ ngôn ngữ bạn nói. STT tương thích OpenAI có thể dùng gợi ý ngôn ngữ tùy chọn của endpoint; hiệu quả tùy engine.
- **Persona nói chậm hoặc thiếu biểu cảm:** giọng streaming tương thích có thể phát khi câu còn đang tổng hợp. Các giọng khác đợi tổng hợp xong câu. Chỉ dẫn cách đọc được hỗ trợ tùy model và chế độ.

Với bot tự host, xem [khắc phục sự cố thoại Docker](/self-hosting/docker-compose/#voice-troubleshooting). Nếu dùng bot hosted với dịch vụ riêng, đăng ký endpoint bot có thể truy cập qua HTTPS công khai. Xem [hồ sơ truy cập từ xa](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Text-to-Speech
<!-- anchor: text-to-speech -->

Yêu cầu persona gửi tin nhắn thoại hoặc dùng `/generate voice-message`. Bật `Tin nhắn thoại và trò chuyện thoại` trong `/config` > `Plugin` > `Công cụ khả dụng`, rồi đặt giọng trong `/config` > `Persona` > `Giọng nói`.

Một persona chỉ gửi tối đa một tin nhắn thoại cho mỗi phản hồi.

Persona đồng bộ với preset có sẵn giọng có thể nói ngay khi bạn chọn model TTS tương thích. Sau khi gán mẫu tham chiếu tùy chỉnh, bạn có thể chọn lại mẫu của preset trong danh sách giọng.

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

Máy chủ giọng nói tương thích OpenAI có thể cung cấp giọng theo tên. Chọn endpoint đã đăng ký trong vị trí `TTS (Sao chép giọng đọc)`, rồi nhập tên giọng của máy chủ trong `/config` > `Persona` > `Giọng nói`.

Với ZONOS3-Mini, chọn `openai-compatible-tts` trong `/providers`. TomoriBot nhận diện máy chủ khi bạn lưu kết nối. Bạn có thể đặt bất kỳ tên nào cho model giọng nói. Chọn mẫu tham chiếu trong `/config` > `Persona` > `Giọng nói`. TomoriBot đăng ký clip khi dùng lần đầu và dùng lại giọng đó cho các yêu cầu sau. Xem [hướng dẫn thiết lập ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/). Cuộc gọi stream PCM từ ZONOS, còn tin nhắn thoại dùng WAV.

Nếu máy chủ hỗ trợ điều khiển tâm trạng, nhập một lựa chọn như `calm` hoặc `excited` vào `Chỉ dẫn diễn đạt (Tùy chọn)`.

[Irodori v5 Small](/self-hosting/local-endpoints/text-to-speech/irodoritts/) hỗ trợ sao chép và thiết kế giọng đọc tiếng Nhật. Chọn `Thẻ Irodori v5` để các chỉ dẫn diễn đạt không xuất hiện trong bản chép lời.

### Các engine clone giọng nói cục bộ (self-hosted)

Trên các phiên bản self-hosting, bạn có thể chạy máy chủ sao chép giọng nói cục bộ. Quy trình làm việc: khởi động máy chủ, đăng ký kết nối và model của nó trong `/providers`, chọn nó trong `/providers`, rồi chọn **+ Thêm mẫu giọng** trong danh sách giọng dưới `/config` > `Persona` > `Giọng nói` để tải lên mẫu tham chiếu và gán cho persona đó trong một bước, hoặc quản lý toàn bộ thư viện dưới `/config` > `Model` > `Tham số & Giọng đọc TTS`. Mọi định dạng âm thanh đều được chấp nhận (tự động chuyển đổi sang WAV đơn âm); các clip dài 10 đến 20 giây không có nhạc nền là hiệu quả nhất.

Mỗi engine có hướng dẫn thiết lập riêng:

- [Chatterbox-Turbo/Nano](/vi/self-hosting/local-endpoints/text-to-speech/chatterbox/): nhân bản giọng nói tiếng Anh nhanh chóng với các thẻ cảm xúc như `[laugh]`.
- [Qwen3-TTS](/vi/self-hosting/local-endpoints/text-to-speech/qwen3tts/): đa ngôn ngữ (10 ngôn ngữ) cộng với chế độ VoiceDesign ngôn ngữ tự nhiên.
- [MOSS-TTS](/vi/self-hosting/local-endpoints/text-to-speech/moss/): nhân bản đa ngôn ngữ và thiết kế giọng nói tiếng Anh hoặc tiếng Trung.
- [IrodoriTTS](/vi/self-hosting/local-endpoints/text-to-speech/irodoritts/): Công cụ chuyên dụng của Nhật Bản đọc biểu tượng cảm xúc dưới dạng tín hiệu cảm xúc.

Xem [Bảng so sánh chuyển văn bản sang giọng nói](/vi/self-hosting/local-endpoints/text-to-speech/) để biết hướng dẫn về phần cứng và danh sách công cụ đầy đủ.

## Speech-to-Text
<!-- anchor: speech-to-text -->

Model phiên âm biến tệp đính kèm âm thanh thành văn bản mà TomoriBot có thể sử dụng trong cuộc trò chuyện. Hãy chọn model này riêng biệt với TTS trong `/config` > `Model` > `Chuyển đổi model` bằng cách chọn một nhà cung cấp, sau đó chọn một model. Chọn `- Không có model` để dừng phiên âm bằng khóa của máy chủ. Google, Vertex AI, OpenRouter và ElevenLabs cung cấp các model phiên âm hosted, và việc thêm một trong các khóa của họ sẽ chọn model mặc định khi chưa có model nào khác phiên âm. OpenRouter liệt kê nhiều model phiên âm; hãy đăng ký bất kỳ model nào theo ID model của nó trong `/providers`. ElevenLabs cung cấp `scribe_v3` (mặc định) và `scribe_v2` cũ hơn. Endpoint phiên âm tùy chỉnh chỉ dành cho máy chủ. Đối với các tùy chọn cục bộ, hãy xem [Speech-to-Text guides](/self-hosting/local-endpoints/speech-to-text/).

Bạn cũng có thể chọn model phiên âm cá nhân trong `/personal config`. Khi đó tin nhắn thoại của riêng bạn sẽ dùng khóa của bạn trước và chuyển sang model của máy chủ nếu tính năng dự phòng máy chủ được bật. Phiên âm hosted được tính phí bởi nhà cung cấp cho mỗi tin nhắn thoại mà nó phiên âm.

Trong trò chuyện thoại, ElevenLabs Scribe v3 và v2 cùng Google Gemini 3.5 Transcribe gửi âm thanh trong lúc bạn nói. Endpoint tùy chỉnh tương thích OpenAI có thể streaming nếu hỗ trợ phiên âm realtime thủ công. Model live hosted tính giá realtime cho chủ khóa cá nhân hoặc máy chủ đang dùng. Vertex, OpenRouter và endpoint tùy chỉnh khác phiên âm từng đoạn sau khi bạn ngừng nói. Nếu yêu cầu streaming thất bại, TomoriBot phiên âm đoạn đã lưu bằng endpoint theo lô.

Bản chép lời cho tệp âm thanh và tin nhắn thoại mặc định tắt, nhưng TomoriBot vẫn dùng bản phiên âm thành công trong hội thoại. Bật `Bản chép lời nói` trong `/config` > `Hành vi` > `Hành vi thông báo` để đăng trong trò chuyện. Khi tắt, TomoriBot lưu đệm bản phiên âm trong hai giờ. Nếu tin nhắn vẫn còn trong hội thoại gần đây sau thời gian đó hoặc sau khi khởi động lại, việc phiên âm có thể bị tính phí lại.
