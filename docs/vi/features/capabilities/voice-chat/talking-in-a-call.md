---
title: "Trò chuyện trong cuộc gọi"
sidebar:
  order: 2
aiGenerated: true
---

Khi TomoriBot đã vào kênh thoại, bạn cứ nói chuyện bình thường. Cô ấy nghe mọi người, tự chọn
lúc trả lời và có thể tìm kiếm trên web, đọc kênh hoặc đặt lời nhắc ngay trong cuộc trò chuyện.
Hãy hoàn tất [thiết lập](/features/capabilities/voice-chat/setup/) trước.

## Bắt đầu, chuyển hoặc kết thúc cuộc gọi
<!-- anchor: start-move-or-end-a-call -->

Chạy `/voice join` và chọn `mode`. Hãy ở lại kênh thoại cho đến khi thiết lập xong. Việc khởi
động model trên dịch vụ của nhà cung cấp có thể dùng hạn mức hoặc credit của dịch vụ đó.

| Tùy chọn | Tác dụng |
|---|---|
| `mode` | `Mặc định (chậm hơn nhưng có thể tìm kiếm web, v.v.)` cho phép dùng công cụ. `Tối giản (nhanh hơn nhưng không có công cụ)` bỏ qua công cụ và việc tìm kiếm tài liệu máy chủ. `Live (Gemini, một người nói)` bắt đầu cuộc gọi [Gemini Live](/features/capabilities/voice-chat/gemini-live/). |
| `persona` | Chọn một alter trong danh sách hoặc nhập tên đầy đủ của alter đó. Để trống để gọi persona chính. |
| `channel` | Mời cô ấy vào kênh thoại khác hoặc chuyển cuộc gọi đang diễn ra. |
| `stay` | `true` giữ cô ấy kết nối sau khi mọi người rời đi. Nếu không, cô ấy rời sau năm phút khi phòng chỉ còn bot. |
| `nudges` | `false` tắt tính năng tự bắt chuyện. |
| `whitelist_bot` | Cho phép một tài khoản TomoriBot khác tham gia trò chuyện. |
| `diagnostics` | Đăng [báo cáo độ trễ](/features/capabilities/voice-chat/troubleshooting/#latency-report) khi kết thúc cuộc gọi. |

Khi bạn gọi một alter, Discord vẫn hiển thị tên và avatar của persona chính trong kênh thoại.
Chuyển kênh hoặc làm mới cuộc gọi vẫn giữ nguyên persona. Để đổi persona, hãy chạy `/voice leave`
rồi bắt đầu cuộc gọi mới.

Khi chuyển kênh, cô ấy mang theo hội thoại gần đây và giữ các giá trị `stay`, `nudges` và
`diagnostics` nếu bạn không đổi. Khi bạn đặt quyền riêng tư thành `Không`, cô ấy có thể nhắc
đến hoạt động bạn chia sẻ trên Discord trong lời chào, chẳng hạn như bài bạn đang nghe trên
Spotify. Cô ấy bỏ qua lời chào nếu không có người nghe.

Dùng `/voice leave` để kết thúc cuộc gọi hoặc nhờ cô ấy ngắt máy. Bất kỳ ai trong cuộc gọi đều
có thể chuyển kênh hoặc kết thúc cuộc gọi. Người điều hành có quyền `Di chuyển thành viên`
hoặc `Quản lý máy chủ` có thể làm việc đó từ bên ngoài. Ngắt kết nối cô ấy qua Discord cũng kết
thúc cuộc gọi. Nếu mạng chỉ gián đoạn trong chốc lát, cô ấy tiếp tục cuộc trò chuyện đang dở.

## Nói chuyện với cô ấy
<!-- anchor: talk-with-her -->

- **Khi chỉ có bạn và TomoriBot:** bạn có thể nói mà không cần dùng từ kích hoạt. Nếu cần thêm
  thời gian để nghĩ, hãy nói "hold on" hoặc "ちょっと待って".
- **Trong nhóm:** cô ấy theo dõi cuộc trò chuyện và tự chọn lúc trả lời. Khi không chắc, cô ấy
  thường im lặng. Việc quyết định có trả lời hay không có thể dùng credit văn bản ngay cả khi
  cô ấy im lặng.
- **Để cô ấy chú ý** hoặc để yêu cầu dùng công cụ ở chế độ
  `Mặc định (chậm hơn nhưng có thể tìm kiếm web, v.v.)`, hãy gọi tên cô ấy ở đầu hoặc cuối câu:
  "Mirri, bạn nghĩ sao?" Trong khoảng sáu giây sau khi cô ấy trả lời, bạn có thể nói tiếp mà
  không cần gọi tên.
- **Ngắt lời** bất cứ lúc nào bằng cách lên tiếng, hoặc dùng `/voice say` để gõ khi bạn đang gọi.

Cô ấy chào người mới tham gia và nhận ra khi có người rời đi.

Nếu cooldown trò chuyện của máy chủ chặn bạn, cảnh báo trong phần trò chuyện của kênh thoại sẽ
cho biết khi nào có thể thử lại và biến mất sau khi hết cooldown. Trong cuộc gọi nhóm, cảnh báo
hiện tên hiển thị của bạn mà không gửi thông báo nhắc tên. Với `/voice say`, cảnh báo xuất hiện
trong phản hồi riêng tư của lệnh.

### Tự bắt chuyện
<!-- anchor: spontaneous-topics -->

Khi cuộc gọi lắng xuống, cô ấy có thể bắt chuyện. Ai cũng có thể đáp mà không cần gọi tên.
Hãy nói "be quiet" để cô ấy ngừng bắt chuyện cho đến khi bạn nói với cô ấy lần nữa, hoặc đặt
`nudges:false` cho cả cuộc gọi. [`Độ hoạt ngôn`](/features/chatting-personality/natural-nudges/)
quyết định tần suất cô ấy lên tiếng. Chọn `Im lặng` để tắt tính năng này. Việc tự bắt chuyện có
thể dùng credit văn bản và giọng nói của một người đang nghe.

### Hai tài khoản TomoriBot trong một cuộc gọi
<!-- anchor: two-tomoribots-in-one-call -->

Chạy `/voice join` cho mỗi bot và chọn bot còn lại trong `whitelist_bot`. Đặt tên khác nhau để
có thể gọi riêng từng bot. Hai bot thay phiên nhau trả lời câu hỏi mở và có thể đáp lại nhau
tối đa bốn lần trước khi đợi bạn lên tiếng. Nói "guys, stop" hoặc "二人とも待って" để tạm dừng
hai bot, rồi nói "go on" để chúng tiếp tục.

## Nói chuyện từ kênh văn bản
<!-- anchor: talk-from-a-text-channel -->

Trong cuộc gọi ở chế độ Mặc định hoặc Tối giản, bạn có thể trả lời tin nhắn của persona hoặc
dùng từ kích hoạt của persona đó trong bất kỳ kênh văn bản nào. Khi bạn nhắc trực tiếp đến
bot, bạn đang gọi persona chính, kể cả khi đang nói chuyện với một alter. Persona trong
cuộc gọi trả lời bằng giọng nói và có thể xem ảnh trong tin nhắn của bạn nếu model hỗ trợ.
Nếu không phát được giọng, cô ấy sẽ trả lời bằng văn bản.

Khi không ở trong kênh thoại nào, bạn có thể nhờ cô ấy chuyển lời: "Mirri, nói với mọi người
trong cuộc gọi là bữa tối đã sẵn sàng." Bạn cần bật `Nhắn tin liên kênh` và có quyền tham gia
cũng như nói trong phòng đó.

## Nhờ cô ấy làm việc
<!-- anchor: ask-her-to-do-things -->

Trong chế độ `Mặc định (chậm hơn nhưng có thể tìm kiếm web, v.v.)`, khi đã bật công cụ tương ứng:

- **Tra cứu:** "Mirri, thời tiết ở Tokyo thế nào?" Cô ấy có thể nói một câu ngắn trong lúc tìm.
- **Đọc kênh:** "Mirri, mình vừa đăng ảnh mèo ở general." Cô ấy đọc tối đa 10 tin nhắn gần đây.
  Cô ấy chỉ đọc kênh riêng tư nếu mọi người trong cuộc gọi đều có quyền đọc.
- **Đăng tin nhắn:** "Mirri, gửi lời chào vào general nhé." Bạn và cô ấy đều cần có quyền đăng
  trong kênh công khai đó.
- **Đặt [lời nhắc](/features/capabilities/scheduled-tasks/):** cô ấy đọc lời nhắc thành tiếng
  khi đến giờ. Nếu bạn đã rời cuộc gọi, lời nhắc sẽ xuất hiện trong phần trò chuyện của kênh thoại.
- **Dùng [MCP](/features/capabilities/tools-and-extensions/mcp-servers/#mcps-in-voice-calls) của
  máy chủ:** "Mirri, việc tiếp theo trên bảng công việc của nhóm mình là gì?" Mọi người trong cuộc
  gọi đều nghe được câu trả lời.

## Bản chép lời, quyền riêng tư và bộ nhớ
<!-- anchor: transcripts-privacy-and-memory -->

Bật `Bản chép lời nói` trong `/config` > `Hành vi` > `Hành vi thông báo` để lời nói của mọi
người xuất hiện trong phần trò chuyện của kênh thoại. Tùy chọn này mặc định tắt. Nếu bật trong
lúc đang gọi, hãy bắt đầu cuộc gọi mới hoặc chuyển sang phòng khác để thấy bản chép lời.

Nếu trong phòng có người dùng quyền riêng tư `Đầy đủ`, TomoriBot sẽ từ chối tham gia. Cô ấy sẽ
rời đi nếu người đó vào sau. Người dùng quyền riêng tư `Một phần` vẫn có thể tham gia. Hãy rời
kênh thoại trước khi đổi mức riêng tư trong `/personal config`.

Câu trả lời bằng giọng được đưa vào bộ nhớ ngắn hạn của kênh thoại ngay cả khi tắt bản chép lời.
Khi cuộc gọi kết thúc, cô ấy có thể lưu [bộ nhớ dài hạn](/features/knowledge/memory/long-term-memory/)
nếu máy chủ cho phép. Để trả lời nhanh, model bỏ qua bước suy nghĩ và chỉ dùng bộ nhớ cá nhân
của bạn.
