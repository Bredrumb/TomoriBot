---
title: "Tạo hình ảnh"
sidebar:
  order: 1
---

TomoriBot có thể tạo hình ảnh từ mô tả hoặc chỉnh sửa hình ảnh tham chiếu. Hãy hỏi cô ấy trong cuộc trò chuyện hoặc sử dụng
`/generate image`. Để tạo ảnh thủ công bằng [NovelAI](/features/integrations/novelai/#image-generation), hãy sử dụng `/novelai generate image`.

:::tip
Nếu bạn yêu cầu vẽ trong cuộc trò chuyện nhưng không nhận được ảnh, hãy chọn `Tự viết prompt`
trong `/generate image`. Chế độ này gọi trực tiếp model tạo ảnh ngay cả khi model trò chuyện
không dùng được công cụ.
:::

Khi chọn `Vẽ lại diễn biến hiện tại`, dùng `persona` để chọn persona lên ý tưởng và đăng ảnh.
Nếu bạn để trống, persona chính sẽ đăng ảnh. Nếu bạn không thể dùng persona chính trong kênh này,
TomoriBot sẽ chọn persona khả dụng đầu tiên. Chế độ `Tự viết prompt` bỏ qua tùy chọn `persona`.

## Những việc bot có thể làm

- **Chuyển văn bản thành hình ảnh**: tạo hình ảnh từ mô tả.
- **Hình ảnh thành hình ảnh**: chỉnh sửa hoặc tạo kiểu lại cho hình ảnh hiện có.
- **Inpainting**: vẽ lại một vùng cụ thể trong khi giữ nguyên phần còn lại.
- **Outpainting**: mở rộng khung vẽ ra ngoài khung ban đầu.
- **Tỷ lệ khung hình có thể tùy chỉnh**.
- **Hình ảnh tham khảo**: lấy từ tệp đính kèm tin nhắn, sticker, biểu tượng cảm xúc hoặc hình đại diện của người dùng và cá nhân. Đề cập đến người dùng hoặc cá nhân để lấy hình đại diện của họ làm tài liệu tham khảo.

Tham số tùy chọn `model` chọn model cho hình ảnh này mà không làm thay đổi các giá trị mặc định của bạn.
Gợi ý tự động bao gồm các model tương thích từ nhà cung cấp đã lưu của máy chủ và nhà cung cấp cá nhân của bạn;
các mục cá nhân hiển thị `(qua nhà cung cấp cá nhân)`. Hãy để trống để dùng model thông thường. Trong chế độ Tự động,
tùy chọn này chọn model tạo ảnh trong khi model lập kế hoạch prompt vẫn giữ nguyên.

Đặt `nsfw` thành `true` để ẩn hình ảnh đã tạo sau spoiler Discord, trong cả hai chế độ. Điều này chỉ
thay đổi cách Discord hiển thị ảnh; nó không thay đổi việc tạo ảnh hay bộ lọc nội dung của nhà cung cấp.

Chế độ chỉnh sửa nào khả dụng tùy thuộc vào chương trình phụ trợ đang hoạt động. Tính năng chuyển văn bản thành hình ảnh và hình ảnh thành hình ảnh hoạt động trên các nhà cung cấp đám mây (Google, Vertex, OpenRouter). Inpainting và outpainting được hỗ trợ bởi các endpoint tùy chỉnh [ComfyUI](/vi/self-hosting/local-endpoints/setup-comfyui/) cục bộ và phụ thuộc vào khả năng được khai báo của endpoint đó. Các chế độ mà thiết lập của bạn không hỗ trợ sẽ tự động bị ẩn khỏi model.

Khi cô ấy tạo một hình ảnh, cô ấy kết hợp các thẻ xuất hiện của cá nhân bạn với các thẻ tích cực và tiêu cực trên toàn máy chủ (nếu được hỗ trợ). Kết quả xuất hiện dưới dạng thư viện phương tiện Discord với các chi tiết về thế hệ, bao gồm mọi người dùng hoặc cá tính được tham chiếu.

## Tùy chỉnh thẻ tag
<!-- anchor: tag-customization -->

Mọi nguồn thẻ đều có thể được chỉnh sửa tại chỗ bằng một phương thức điền sẵn:

- **`/config` > `Persona` > `Chi tiết tạo hình ảnh`**: thẻ `Ngoại hình` của người được chọn (trông cô ấy như thế nào). Yêu cầu quyền Quản lý máy chủ.
- **`/personal config`**: thẻ xuất hiện của riêng bạn, được áp dụng bất cứ khi nào thế hệ hình ảnh tham chiếu đến bạn. Theo dõi bạn trên mọi máy chủ (xem [Cá nhân hóa](/vi/features/knowledge/personalization/)).
- **`/config` > `Model` > `Mặc định tạo hình ảnh`**: sử dụng `Sửa tích cực` và `Sửa tiêu cực` để đặt các thẻ mặc định được thêm vào hoặc loại bỏ khỏi mọi thế hệ. Thẻ phủ định chỉ áp dụng khi phần phụ trợ hỗ trợ lời nhắc phủ định. Việc gửi một ô trống sẽ đặt lại các giá trị mặc định tích hợp sẵn.

Theo mặc định, TomoriBot sẽ thử vẽ minh họa cho các tương tác vui trong cuộc trò chuyện và
khi bạn dùng `/reward` hoặc `/punish`. Đặt `generate_image` thành `false` để bỏ qua ảnh cho
cả hành động của bạn lẫn hành động đáp lại của persona. Mỗi lần tương tác có tối đa một ảnh.
Nếu bạn vẫn bật tạo ảnh nhưng hành động đầu tiên chưa có ảnh, lượt đáp lại đầu tiên có thể
thêm ảnh. Mỗi lệnh mới bắt đầu một lượt tương tác mới.

- Mở `/providers` hoặc `/personal providers` và chọn **Đổi model tạo ảnh mặc định**.
  Chế độ **Tự động** sẽ dùng model tạo ảnh từ văn bản được bật gần nhất.
- Trong `/config` > **Model** > **Mặc định tạo hình ảnh**, chọn **Đổi mẫu phong cách mặc định**.
  Để dùng mẫu khác cho một hành động, hãy tìm theo tên hoặc mục đích trong `style_snippet`.

Nếu model hỗ trợ, TomoriBot yêu cầu ảnh nhỏ hơn cho các tương tác vui để tiết kiệm hạn mức
của nhà cung cấp. Mỗi ảnh tạo bằng khóa của máy chủ tính một lượt vào hạn mức tạo ảnh của bạn.
Các cài đặt này chỉ áp dụng cho tương tác vui. Khi tạo ảnh thông thường, TomoriBot vẫn dùng
model, phong cách và kích thước như trước.

TomoriBot vẽ cả hai người trong ảnh ngang và thay đổi tư thế, đạo cụ và biểu cảm. Ví dụ,
`/punish bonk` có thể dùng búa đồ chơi, búa thép hoặc vồ gỗ. Với `/reward feed` hoặc khi
cho ăn trong cuộc trò chuyện, TomoriBot chỉ vẽ riêng món ăn trong ảnh vuông nếu cả hai
người đều phải dùng hình đại diện không có khuôn mặt.

Nếu bạn không có thẻ ngoại hình hay ảnh tham chiếu nhân vật dùng được, TomoriBot có thể gửi
avatar của bạn trên máy chủ cho nhà cung cấp tạo ảnh có hỗ trợ. Nếu bạn chưa đặt avatar riêng
cho máy chủ, TomoriBot sẽ dùng avatar Discord chung của bạn. Khi bạn đặt mức riêng tư là
`Đầy đủ`, TomoriBot bỏ qua cả hai. NovelAI dùng mô tả bằng văn bản cho từng nhân vật để
phân biệt ngoại hình của họ.

Nếu trong ảnh vẫn có hình người không có khuôn mặt, hãy nhấn `Ai thế này?` bên dưới ảnh
để tìm cài đặt ngoại hình tương ứng.

Nếu người gửi nêu lý do, bất kỳ ai thấy hành động đó đều có thể nhấn `Lý do` để đọc trong
tối đa 30 ngày, kể cả khi không có ảnh.

Nếu tạo ảnh thất bại, TomoriBot vẫn đăng hành động. Nhấn `Lỗi tạo ảnh` để xem giải thích
riêng tư. Thông tin chi tiết có sẵn trong tối đa 15 phút. Nếu nhà cung cấp trả về thêm
thông tin và bạn dùng khóa riêng, hãy nhấn `Xem lỗi đầy đủ` để đọc. Nếu dùng khóa của máy chủ,
bạn cần quyền `Quản lý máy chủ`.

## Mẫu phong cách
<!-- anchor: style-snippets -->

Trong cả hai chế độ của `/generate image`, dùng `style_snippet` để tìm các mẫu phong cách
đã lưu theo tên hoặc mục đích. Chọn một mẫu rồi mô tả cảnh bạn muốn vẽ. Với `Tự viết prompt`,
TomoriBot áp dụng mẫu trực tiếp vào prompt của bạn.

Trong cuộc trò chuyện, bạn có thể yêu cầu "Vẽ một sân ga yên tĩnh theo phong cách Chiều mưa."
TomoriBot cũng có thể tự chọn mẫu theo mô tả khi trò chuyện hoặc khi bạn để trống
`style_snippet` trong chế độ tự động. Trong cả hai trường hợp, TomoriBot thêm nội dung
của mẫu vào các thẻ tích cực mặc định của máy chủ.

Người quản lý máy chủ có thể lưu tối đa 24 mẫu phong cách trong
`/config` > `Model` > `Mặc định tạo hình ảnh`. Mọi người trên máy chủ đều có thể dùng các mẫu này.
TomoriBot giữ nguyên cách viết hoa khi lưu tên mẫu nhưng không phân biệt chữ hoa và chữ thường
khi tìm mẫu, nên `Chiều mưa` và `chiều mưa` đều chỉ cùng một phong cách.

Model trò chuyện thấy tên và mục đích của từng mẫu. Nhà cung cấp dịch vụ tạo ảnh nhận các thẻ
hoặc đoạn văn của mẫu đã chọn. Người quản lý máy chủ có thể xem toàn bộ nội dung mẫu trong
trình chỉnh sửa và tệp xuất cấu hình.

## Tra cứu thẻ
<!-- anchor: tag-lookup -->

Khi bật **Tìm kiếm Danbooru** (`/config` > Plugin > Công cụ khả dụng), mình có thể tra cứu chính xác thẻ và trang phục của nhân vật trước khi vẽ, để yêu cầu như "OC của tôi mặc trang phục của Ryza" sẽ vẽ trang phục của Ryza cho OC của bạn. Xem [Tra cứu thẻ Danbooru](/features/capabilities/tools-and-extensions/danbooru/).

Mình sẽ tra cứu thẻ đáng tin cậy hơn với preset chỉ dẫn hệ thống `Default + Image Generation Expert` (`/config` > Hành vi > Hành vi chung), preset này cũng hướng dẫn mình cách sắp xếp các thẻ anime và khi nào nên viết bằng văn xuôi. `/generate image` ở chế độ Auto cũng có thể tra cứu thẻ.

## Thiết lập

1. Định cấu hình model hình ảnh với `/config` > `Model` > `Chuyển đổi model`.
2. Bật `Tạo hình ảnh` trong `/config` > `Plugin` > `Công cụ khả dụng`.
3. Hỏi cô ấy trong phần trò chuyện hoặc chạy `/generate image`.

## Hỗ trợ nhà cung cấp

Tạo hình ảnh gốc có sẵn trên Google, Vertex AI, Vertex AI Express, OpenRouter, Z.ai, NVIDIA NIM và NovelAI (theo kiểu anime). Để biết ma trận nhà cung cấp đầy đủ, hãy xem [Nhà cung cấp & Model](/vi/features/setup-administration/providers-and-models/#supported-providers).

Để tạo cục bộ trên phần cứng của riêng bạn thông qua ComfyUI, hãy xem [Thiết lập: ComfyUI](/vi/self-hosting/local-endpoints/setup-comfyui/).
