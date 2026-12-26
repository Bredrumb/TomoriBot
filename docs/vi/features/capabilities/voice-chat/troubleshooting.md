---
title: "Khắc phục sự cố trò chuyện thoại"
sidebar:
  label: "Khắc phục sự cố"
  order: 4
aiGenerated: true
---

Cách xử lý khi không bắt đầu được cuộc gọi, persona không trả lời hoặc trả lời chậm.

## Đặt lại cuộc trò chuyện
<!-- anchor: reset-the-conversation -->

Nếu persona lặp lại hoặc trả lời bất thường, hãy chạy `/voice refresh` ngay trong cuộc gọi.
Cô ấy quên nội dung cuộc gọi từ đầu, kể cả lời chào và bộ nhớ ngắn hạn của kênh thoại, rồi
đợi bạn nói hoặc gõ. Lệnh đăng xác nhận công khai. Danh sách chặn của máy chủ cũng chặn
`/voice refresh` và `/voice leave`, kể cả với người điều hành.

## Xử lý khi cuộc gọi không bắt đầu hoặc persona không trả lời
<!-- anchor: fix-a-call-that-will-not-start-or-answer -->

- **`/voice join` báo thiếu cài đặt.** Làm theo cảnh báo riêng tư. Kiểm tra xem kênh còn chỗ
  và cả bạn lẫn bot đều không bị máy chủ tắt micrô.
- **Quyền kích hoạt chặn cuộc gọi.** Nhờ người quản lý máy chủ mở `/config` > `Hành vi` >
  [Quyền kích hoạt](/features/setup-administration/server-moderation/#trigger-access). Nếu máy chủ
  giới hạn kênh, danh sách phải có kênh thoại, kể cả khi bạn chạy `/voice join` trong kênh văn bản
  được phép. Nếu persona bạn chọn có danh sách riêng trong `Persona`, hãy thêm kênh thoại vào đó.
  Nếu máy chủ giới hạn vai trò, bạn cần có một trong các vai trò đó. Các giới hạn này vẫn áp dụng
  khi bật Luôn trả lời.
- **Chỉ tài khoản của bạn bị chặn.** Nhờ người quản lý máy chủ kiểm tra `/moderation` >
  `Blacklist người dùng` để xem bạn có trong danh sách chặn của máy chủ hoặc bị tắt tiếng hay
  bị chặn riêng đối với persona bạn muốn gọi không.
- **Quyền riêng tư chặn cuộc gọi.** Mọi người trong cuộc gọi cần chọn `Một phần` hoặc `Không`
  trong `/personal config` > `Quyền riêng tư`. Ai muốn giữ quyền riêng tư `Đầy đủ` có thể rời
  kênh thoại trước khi bắt đầu cuộc gọi.
- **Model gặp lỗi khi khởi động.** Kiểm tra model đã chọn, khóa của model đó và hạn mức hoặc
  credit còn lại. Nếu dùng giọng tham chiếu, kiểm tra yêu cầu của engine về mẫu và bản chép lời.
  Khởi động các engine cục bộ và đợi chúng sẵn sàng. Lỗi khởi động không làm gián đoạn cuộc gọi
  đang diễn ra.
- **Gõ được nhưng micrô không hoạt động.** Tạm thời dùng `/voice say`. Kiểm tra xem Discord có
  nhận micrô, cài đặt quyền riêng tư có cho phép bot nghe, và model chuyển giọng nói thành văn
  bản có hỗ trợ ngôn ngữ của bạn hay không.

Nếu bạn chạy bot trong Docker, xem [Khắc phục sự cố thoại trong Docker](/self-hosting/docker-compose/#voice-troubleshooting).

## Câu trả lời quá chậm
<!-- anchor: replies-are-too-slow -->

Model trả lời thường mất nhiều thời gian nhất, nên hãy kiểm tra model này trước.
[Báo cáo độ trễ](#latency-report) cho biết bước nào chậm.

- **Chọn model trả lời nhanh.** Những model nhỏ và nhanh như DeepSeek Flash trên DeepSeek hoặc
  Claude Haiku trên Anthropic trả lời sớm hơn các model lớn. Câu trả lời bằng giọng vốn đã bỏ
  qua bước suy nghĩ.
- **Tự chạy model trả lời.** Một [model cục bộ](/self-hosting/local-endpoints/setup-local-llm/)
  chạy trên GPU mạnh không cần gửi yêu cầu tới dịch vụ bên ngoài.
- **Chọn giọng hỗ trợ streaming.** Giọng [hỗ trợ streaming trong cuộc gọi](/features/capabilities/voice-chat/setup/#local-text-to-speech)
  bắt đầu phát khi câu còn đang được tổng hợp. Các giọng khác đợi đến khi tổng hợp xong từng
  cụm lời mới phát.
- **Phiên âm ngay khi bạn nói.** [Engine chuyển giọng nói thành văn bản](/features/capabilities/voice-chat/setup/#local-speech-to-text)
  có thể phiên âm trong lúc bạn nói để bớt phải đợi sau khi bạn dừng.

## Báo cáo độ trễ
<!-- anchor: latency-report -->

Cấp cho bot quyền `đính kèm tập tin` trong kênh thoại và bắt đầu bằng
`/voice join diagnostics:true`. Khi cuộc gọi kết thúc hoặc chuyển phòng, cô ấy đăng
`voice-latency.md` trong phần trò chuyện của phòng đó. Báo cáo đo thời gian từng bước từ khi
bạn nói xong đến khi bot bắt đầu gửi âm thanh trả lời và liệt kê các model đã dùng. Báo cáo
không ghi lại nội dung hay danh tính người nói.

Báo cáo không đo được lúc từ đầu tiên của câu trả lời phát ra loa. Hãy đo thời điểm đó bằng
ứng dụng Discord đang tham gia cuộc gọi.
