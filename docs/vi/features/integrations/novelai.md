---
title: "NovelAI"
sidebar:
  order: 4
aiGenerated: true
---

NovelAI kết nối các model văn bản (`GLM 4.6`, `Xialong`, `Kayra`, `Erato`) và tính năng tạo hình ảnh anime. Bạn có thể sử dụng NovelAI cho cả hai hoặc kết hợp tính năng tạo hình ảnh của NovelAI với một nhà cung cấp trò chuyện khác.

## Model văn bản và gói thuê bao
<!-- anchor: text-models-and-subscription -->

| Model | Ghi chú |
|---|---|
| `GLM 4.6` | Mặc định |
| `Xialong` | Cần gói Opus. Khi chọn, TomoriBot kiểm tra key đã lưu của bạn hoặc key bạn thêm tiếp theo |
| `Erato` | Cần gói Opus |
| `Kayra` | |

Gói thuê bao của key đang phục vụ quyết định hạn ngạch ngữ cảnh cho phép. Quản lý máy chủ có thể kiểm tra hạn ngạch tạo lượt của Opus bằng `/novelai usage`.

[Hướng dẫn định dạng chat](https://docs.novelai.net/en/text/chatformat/) của NovelAI mô tả cách tiếp cận theo phong cách cốt truyện được dùng cho `Kayra` và `Erato`; `GLM 4.6` và `Xialong` dùng các mẫu chat riêng biệt. Việc lọc và trau chuốt dưới đây là các điều chỉnh của TomoriBot.

## Preset lấy mẫu
<!-- anchor: sampling-presets -->

Khi chuyển model văn bản, cho máy chủ hoặc cho riêng bạn, TomoriBot tải preset của model đó và bật temperature, top-k, top-p và min-p với giá trị của preset.

| Model | Preset |
|---|---|
| `Kayra` | `Carefree-Kayra` |
| `Erato` | `Erato-Shosetsu` |
| `Xialong` | `Default-Xialong` |
| `GLM 4.6` | Giá trị mặc định riêng |

Hãy thay đổi preset hoặc bộ lấy mẫu trong `/config` > `Model` > `Bộ lấy mẫu & Tham số văn bản`. Các chỉnh sửa của bạn được giữ cho đến khi bạn chuyển model, kể cả khi bạn thay key.

## Ngữ cảnh và cài đặt
<!-- anchor: context-and-settings -->

Các cài đặt bị lược bỏ vẫn được lưu trong `/config` > `Hành vi` > `Hành vi chung` cho các nhà cung cấp khác.

| Nội dung hoặc cài đặt | Cách NovelAI xử lý |
|---|---|
| Thuộc tính persona, đoạn hội thoại mẫu, cuộc trò chuyện và bộ nhớ | Được giữ lại, bao gồm cả bộ nhớ cá nhân và bộ nhớ ngắn hạn hiển thị. Các bộ lọc quyền riêng tư và thẻ bộ nhớ vẫn được áp dụng. |
| Lorebook | Giữ nội dung các mục. Lore luôn bật đi cùng thông tin cố định; lore được kích hoạt nằm trên bốn lượt người nói cuối. |
| Prompt hệ thống, persona và kênh; ghi chú ngữ cảnh; quy tắc humanizer; điều hòa hành vi; chỉ dẫn SillyTavern | Bị lược bỏ. Xialong sử dụng prompt hệ thống của NovelAI. |
| Trạng thái, thông tin thời gian/kênh/máy chủ, tài liệu và danh sách emoji/sticker/sprite | Bị lược bỏ. |
| Lời nhắc công cụ bộ nhớ | Bị lược bỏ, bao gồm cả các lời nhắc được tạo trước tùy chỉnh cá nhân hoặc dự phòng. |
| Siêu dữ liệu ATTG và số sao chất lượng | ATTG là viết tắt của Tác giả (Author), Tiêu đề (Title), Thẻ (Tags) và Thể loại (Genre). Xialong đặt siêu dữ liệu lên đầu thông tin cố định và mặc định 4 sao. Erato dùng số sao đã cấu hình; Kayra bỏ qua số sao. |
| Prefill phản hồi | Được giữ lại khi các điều khiển prefill cho phép. |
| Công cụ và phương tiện | Không có lệnh gọi công cụ hay đầu vào hình ảnh/video cho model văn bản. Các lệnh slash và lệnh tạo hình ảnh riêng biệt vẫn khả dụng. |
| Giới hạn token | Được đếm cục bộ và dành sẵn chỗ cho câu trả lời. Độ dài câu trả lời đã cấu hình được ưu tiên hơn độ dài của preset và có thể bị giảm để vừa vặn. |

Nhãn người nói bên ngoài đã biết và các dòng đứng một mình dạng `---` hoặc `***` sẽ dừng đầu ra, ngay cả khi cài đặt dừng người nói dùng chung bị tắt. Tên, biệt danh và nhãn sprite của persona đang trả lời vẫn được cho phép. Bộ bảo vệ cục bộ giữ nguyên mã nguồn; điểm dừng API nguyên bản vẫn có thể khớp bên trong mã được tạo.

## Cắt tỉa ngữ cảnh
<!-- anchor: context-trimming -->

Bộ nhớ và lore dùng chung tối đa 20% cửa sổ ngữ cảnh. Bộ nhớ cũ hơn bị loại trước; các mục không có ngày dùng thứ tự nguồn. Lore luôn bật cũng có thể bị cắt tỉa. Nếu prompt vẫn không vừa, TomoriBot sẽ cắt tỉa theo thứ tự sau:

| Thứ tự | Nội dung bị xóa | Nội dung được bảo vệ |
|---|---|---|
| 1 | Các đoạn hội thoại mẫu thừa | Một lượt trao đổi mẫu khả dụng |
| 2 | Bộ nhớ và lore | Không có mức tối thiểu |
| 3 | Lịch sử cuộc trò chuyện cũ | Tối đa hai lượt trao đổi gần đây |

Thuộc tính persona, siêu dữ liệu ATTG và lượt hiện tại cũng được bảo vệ. Quá trình tạo sẽ thất bại nếu ngữ cảnh được bảo vệ không thể vừa vặn. Việc cắt tỉa không làm thay đổi bộ nhớ, lore và tin nhắn đã lưu.

`/tool prompt snapshot` hiển thị prompt cuối cùng, số lượng token, giới hạn câu trả lời và báo cáo cắt tỉa.

## Trau chuốt văn bản và gửi tới Discord
<!-- anchor: text-polishing-and-discord-delivery -->

Các model NovelAI viết theo phong cách của prompt, nên TomoriBot chỉnh gọn bản sao của lịch sử, bộ nhớ, lore và đoạn hội thoại mẫu gửi tới chúng. Văn bản đã lưu, các nhà cung cấp khác và ngữ pháp không bị thay đổi.

| Được chỉnh gọn | Giữ nguyên |
|---|---|
| Đầu câu và đầu dòng được viết hoa, tên persona dùng kiểu viết hoa đã cấu hình | Mã nguồn, URL, lượt nhắc tới (@mention), định dạng Discord, danh sách, tiêu đề, trích dẫn, bảng và đường phân cách |
| Dấu chấm cuối bị thiếu được thêm vào: `*kisses juno*` trở thành `*Kisses Juno.*` | Các dòng bắt đầu bằng mã, URL, lượt nhắc tới, emoji hoặc ký tự không phải Latinh |
| Bộ nhớ bỏ nhãn chủ sở hữu, ID và tiền tố thẻ | Phần kết thúc bằng emoji, kaomoji, mã hoặc liên kết không bị thêm dấu chấm |
| Tham chiếu câu trả lời, cảm xúc và thông báo quản trị bị xóa. Cử chỉ trở thành hành động | Văn bản nguyên văn của người dùng chứa `System:` |
| | Prefill phản hồi và các phân đoạn tiếp nối |

Cài đặt humanizer của bạn vẫn kiểm soát kiểu viết hoa, dấu câu và việc tách tin nhắn trên Discord.

## Tạo hình ảnh
<!-- anchor: image-generation -->

Chọn các model NovelAI trong `/config` > `Model` > `Chọn model tạo ảnh được phép dùng`, hoặc trong `/personal config` cho nhà cung cấp của riêng bạn. Tạo ảnh trực tiếp bằng `/novelai generate image`, hoặc yêu cầu trong cuộc trò chuyện khi model văn bản hỗ trợ gọi công cụ.

### Ảnh tham chiếu
<!-- anchor: references -->

Hãy cho TomoriBot biết cần dùng phần nào của ảnh tham chiếu, ví dụ: vẽ Mirri theo bảng thiết kế nhân vật của cô ấy, mặc trang phục ở ảnh thứ hai trong bài đăng của bạn. Bạn cũng có thể yêu cầu ảnh đại diện.

| Sao chép từ ảnh tham chiếu | Model |
|---|---|
| Nhân vật hoặc phong cách nghệ thuật (lấy cả hai từ một ảnh vẫn tính là một ảnh tham chiếu) | V4.5, V5 |
| Trang phục | V5 |

- NovelAI [tính thêm 5 Anlas cho mỗi ảnh tham chiếu](https://docs.novelai.net/en/image/precisereference/).
- NovelAI hòa trộn ảnh tham chiếu của những người khác nhau thành một người, nên TomoriBot chỉ dùng ảnh tham chiếu nhân vật cho một người trong mỗi ảnh và vẽ những người còn lại theo mô tả của họ.

### Vẽ lại một phần ảnh
<!-- anchor: redraw-part-of-an-image -->

Hãy nêu tên vùng đó và mô tả nội dung cần thay thế, không kèm ảnh tham chiếu bổ sung. Thao tác này dùng một model V4 hoặc V4.5 của máy chủ và gửi ảnh gốc tới Google Gemini để tìm vùng đó, nên máy chủ cần có thông tin xác thực Google.

### Prompt và chữ trong ảnh
<!-- anchor: prompts-and-text-in-images -->

Preset `Default + Image Generation Expert` viết thẻ theo phong cách imageboard, kèm mô tả ngắn cho các tương tác hoặc vị trí đặt chữ. Trong phân cảnh nhóm, bối cảnh chung và chỉ hướng góc quay được tách khỏi ngoại hình và hành động của từng nhân vật.

Để có lời thoại đọc được, hãy yêu cầu TomoriBot đưa vào đoạn hội thoại chính xác. Lời thoại được đặt trong phần `Text:` ở cuối, còn biển hiệu hoặc màn hình có thể được mô tả trong prompt phân cảnh.

| Model | Ngôn ngữ của chữ |
|---|---|
| V4, V4.5 | Tiếng Anh |
| V5 | Tiếng Anh, tiếng Nhật, tiếng Trung |

Hãy giữ chữ được yêu cầu ngắn gọn và tránh đặt `no text` trong các thẻ tích cực. Vị trí và kiểu chữ, bao gồm cả chữ viết tiếng Nhật dọc, chỉ là gợi ý chứ không được đảm bảo.
