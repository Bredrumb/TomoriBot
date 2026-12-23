---
title: "Nhà cung cấp và model"
sidebar:
  order: 1
---

TomoriBot kết nối với các nhà cung cấp AI bên ngoài thay vì lưu trữ model tích hợp sẵn. Bạn có thể kết nối các dịch vụ được lưu trữ như Google Gemini, OpenRouter và NovelAI hoặc trỏ cô ấy đến các endpoint self-hosting cục bộ. Bạn cần ít nhất một nhà cung cấp để bắt đầu trò chuyện.

## Gói đăng ký

Trên các bản cài đặt TomoriBot được lưu trữ có bật Gói đăng ký, hãy dùng `/subscribe` để liên kết tư cách thành viên Patreon của bạn và xem hạn mức còn lại. Thành viên có quyền Quản lý máy chủ có thể chọn `Tài trợ máy chủ này` trong phần tổng quan hoặc `+ Tài trợ máy chủ hiện tại` trong mục `Máy chủ được tài trợ`. `/providers` cũng cung cấp tùy chọn tài trợ.
Mỗi máy chủ có một người tài trợ đang hoạt động. Mục `Máy chủ đã được tài trợ` bị vô hiệu hóa cho đến khi khoản tài trợ đó được gỡ bỏ. Bạn có thể tài trợ nhiều máy chủ; các máy chủ này sẽ dùng chung hạn mức với mức dùng cá nhân của bạn.

## API key
<!-- anchor: api-keys -->

Thêm khóa nhà cung cấp trong lần thiết lập đầu tiên với `/setup` hoặc sau này từ `/providers` bằng cách chọn `+ Thêm nhà cung cấp mới`. Khóa được mã hóa ở trạng thái lưu trữ nên không ai, kể cả quản trị viên máy chủ, có thể đọc lại chúng.

`/setup` hỏi làm thế nào các câu trả lời sẽ tiếp cận một model trước bất kỳ điều gì khác và câu trả lời sẽ quyết định những gì nó thu thập:

| Cách thức | Những gì nó thu thập |
|---|---|
| Nhà cung cấp AI (Được khuyến nghị) | Một nhà cung cấp từ danh mục cộng với khóa API của nó, được xác thực và mã hóa dưới dạng bản nháp. |
| Endpoint tùy chỉnh | Kết nối endpoint và một model văn bản, được đăng ký bên trong trình hướng dẫn. Xem [Endpoint tùy chỉnh](#custom-endpoints). |
| Người dùng BYOK (chỉ dành cho máy chủ) | Không có gì: máy chủ không có nhà cung cấp riêng, vì vậy các thành viên phải cung cấp nhà cung cấp cá nhân. |

Không có gì được ghi vào cơ sở dữ liệu cho đến khi bạn nhấn `Hoàn tất thiết lập`. Trình hướng dẫn bị bỏ rơi hoặc đã hết hạn sẽ giữ nguyên các hàng nhà cung cấp hiện có của máy chủ. Để thay thế khóa hiện có, hãy sử dụng `/providers`, vì `/setup` sẽ không chạy trên máy chủ đã được định cấu hình.

Việc thay thế API key của nhà cung cấp vẫn giữ nguyên các cài đặt bộ lấy mẫu đã lưu, bao gồm cả giới hạn token đầu ra.

Mỗi nhà cung cấp có các bước tạo khóa riêng. Trong `/help`, chọn `Thiết lập`, sau đó là `Lấy API key` và chọn nhà cung cấp của bạn để xem hướng dẫn từng bước hoặc sử dụng các điểm bắt đầu sau:

| Nhà cung cấp | Ghi chú | Lấy khóa |
|---|---|---|
| Google Gemini | Gói miễn phí, dùng được mọi tính năng. Khuyến nghị thiết lập đầu tiên. | [AI Studio](https://aistudio.google.com/apikey) |
| OpenRouter | Các model trả phí thông qua một API key. | [Key OpenRouter](https://openrouter.ai/settings/keys) |
| NovelAI | Gói đăng ký để kể chuyện, nhập vai và tạo hình ảnh. | [NovelAI](https://novelai.net/) |
| DeepSeek | Model suy luận trả theo mức sử dụng. | [DeepSeek](https://platform.deepseek.com/api_keys) |
| NVIDIA NIM | Lưu trữ văn bản, nội dung nhúng và hình ảnh. | [NVIDIA Build](https://build.nvidia.com/) |
| Anthropic | Model Claude thông qua API (không phải Claude Code). | [Anthropic](https://console.anthropic.com/) |
| Z.ai | Dòng GLM. 🟡 ToS chỉ cho phép dùng cho lập trình và tác nhân. | [Z.ai](https://z.ai/) |
| Vertex AI | Google Cloud thông qua `gcloud` ADC (tốt nhất cho thiết lập nhà phát triển hoặc chạy cục bộ). | xem bên dưới |
| Vertex AI Express | BYOK bằng API key Google Cloud (Xem trước, một phần model Gemini). | [Express Mode](https://console.cloud.google.com/expressmode) |
| Tùy chỉnh | Bất kỳ endpoint tương thích OpenAI nào (Ollama, vLLM, LiteLLM,…). | xem [Endpoint tùy chỉnh](#custom-endpoints) |

:::caution
Không bao giờ chia sẻ khóa API của bạn với bất kỳ ai khác. Thêm hoặc thay thế mã thông báo xác thực Bearer của endpoint tùy chỉnh từ hành động `Sửa endpoint` của nó trong `/providers`.
:::

Người vận hành có thể bật tính năng tự động xóa các API key không sử dụng. Nếu cấu hình đã lưu bị mất khóa, hãy dùng **Sửa** trong `/providers` hoặc `/personal providers` để thêm lại. Cài đặt model đã lưu vẫn được giữ nguyên. Việc xóa khóa đã lưu không thu hồi khóa đó tại nhà cung cấp hoặc xóa các bản sao trong bản sao lưu.

Vertex AI xác thực bằng Thông tin xác thực mặc định của ứng dụng (ADC) thay vì bí mật được lưu trữ. Đối với lưu trữ cục bộ, ADC có thể đến từ `gcloud`; triển khai được lưu trữ trên máy chủ nên sử dụng danh tính khối lượng công việc hoặc tài khoản dịch vụ. Chỉ riêng khóa AI Studio API không thể xác thực toàn bộ Vertex AI. Dự án Google Cloud đã chọn phải có tính năng thanh toán và bật Vertex AI API, đồng thời danh tính máy chủ cần có quyền truy cập Vertex. Người host TomoriBot có thể giới hạn Vertex AI cho một số máy chủ và người dùng nhất định; những trường hợp còn lại được yêu cầu chọn nhà cung cấp khác. Hướng dẫn thiết lập có sẵn từ Google Vertex AI trên trang `API Keys` trong `/help`.

Quá trình thiết lập Google Gemini và Vertex AI xác thực thông tin đăng nhập qua endpoint liệt kê model đã được xác thực, còn Vertex AI Express xác thực khóa API bằng `countTokens`, vì vậy quá trình thiết lập không bao giờ tạo văn bản.

### Tùy chọn: Key Brave Search

Brave Search tách biệt với nhà cung cấp AI của bạn. Thêm key Brave Search trong `/providers` để TomoriBot tìm kiếm được trên web, hoặc xem các cách thiết lập tìm kiếm khác ở trang [Tìm kiếm web](/features/capabilities/tools-and-extensions/web-search/). 🟡 Brave bao gồm tín dụng miễn phí $5/tháng, vì vậy hãy đặt giới hạn sử dụng $5 trong bảng điều khiển Brave để tránh các khoản phí không mong muốn.

## Chọn model

Dùng `/providers` để quản lý thông tin xác thực máy chủ, danh mục model và đăng ký endpoint. Dùng `/config` > `Model` > `Chuyển đổi model` để đặt mặc định của máy chủ. Cả hai lệnh đều yêu cầu quyền quản lý máy chủ.

Các thành viên cá nhân quản lý thông tin xác thực và danh mục của riêng họ bằng `/personal providers`, sau đó chọn các mẫu cá nhân trong `/personal config`. Cài đặt cá nhân tuân theo họ trên mọi máy chủ nơi họ sử dụng TomoriBot. Xem [Cá nhân hóa](/features/knowledge/personalization/#your-own-providers) để biết thiết lập của người dùng.

Cấu hình OpenRouter mới sử dụng DeepSeek Flash Latest cho trò chuyện và Gemini 3.1 Flash Lite làm phương án dự phòng thị giác. Cả hai đều dùng tín dụng OpenRouter. Việc thay thế API key sẽ giữ nguyên lựa chọn thị giác của bạn, bao gồm cả `- No Model`.

Các bảng này có tiêu đề `Nhà cung cấp của máy chủ` và `Nhà cung cấp cá nhân` nên quyền sở hữu rõ ràng khi mở.

Hầu hết tính năng chỉ dùng một model tại một thời điểm. Đối với [tạo hình ảnh](#choosing-image-models), bạn có thể cung cấp cho Tomori nhiều model để lựa chọn.

- **Văn bản**: model trò chuyện chính.
- **Thị giác**: đọc hình ảnh khi model trò chuyện không thể đọc được.
- **Embedding**: hỗ trợ [cơ sở kiến thức tài liệu](/features/knowledge/memory/documents/).
- **Quyết định**: một [model quyết định](#decision-models) đã đăng ký. [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) sử dụng nó để quyết định thời điểm tham gia cuộc trò chuyện.
- **Video**: tạo video.
- **TTS (Thiết kế giọng đọc)**: nói bằng mô tả giọng đọc đã lưu.
- **TTS (Sao chép giọng đọc)**: nói bằng mẫu tham chiếu hoặc giọng của nhà cung cấp.
- **Chuyển giọng nói thành văn bản**: phiên âm tệp đính kèm âm thanh bằng một model phiên âm được lưu trữ hoặc một endpoint tùy chỉnh. Hãy chọn một nhà cung cấp, sau đó chọn model của nhà cung cấp đó; `- Không có model` sẽ dừng việc phiên âm bằng khóa của máy chủ.

Danh sách model đánh dấu model mặc định của từng nhà cung cấp và hiển thị giá bằng đô la Mỹ. Các model Văn bản và Quyết định hiển thị giá trên mỗi 1 triệu token đầu vào và đầu ra. OpenRouter tính phí hình ảnh theo từng ảnh hoặc mỗi 1 triệu token ảnh, còn video tính theo từng giây ở độ phân giải mặc định của TomoriBot. Giá giọng nói tính theo mỗi 1 triệu byte UTF-8 với Fish, mỗi giây âm thanh với Seed hoặc mỗi 1 triệu token với Qwen. Các model hình ảnh do bạn tự đăng ký sẽ không hiển thị giá. Model không có giá niêm yết là model không tính phí theo lượng dùng hoặc chưa có giá trong danh mục của TomoriBot, vì vậy hãy kiểm tra trang giá của nhà cung cấp trước khi dựa vào đó.

Sáu vị trí đầu tiên chọn bản ghi danh mục model. Thay vào đó, các khe TTS và STT chọn endpoint trong phạm vi máy chủ, kích hoạt endpoint đã chọn thay vì ghi cột model. Đăng ký và chỉnh sửa các endpoint đó trong `/providers`. `/personal config` giữ lại sáu khe định tuyến model cá nhân và không bao gồm bộ chọn endpoint TTS/STT cá nhân.

Bạn cũng có thể quản lý các khóa dự phòng để tự động chuyển đổi dự phòng và cân bằng tải trong `/providers`.

### Chọn model tạo ảnh
<!-- anchor: choosing-image-models -->

Trong `/config` hoặc `/personal config`, mở `Model` > `Chuyển đổi model` > `Chọn model tạo ảnh được phép dùng`.
Đánh dấu các model Tomori có thể chọn cho [hình ảnh trong cuộc trò chuyện](/features/capabilities/media-generation/image-generation/)
và tạo ảnh tự động. Nếu danh sách trải dài qua nhiều trang, việc lưu một trang sẽ không làm thay đổi các trang khác.

Lựa chọn cá nhân thay thế lựa chọn của máy chủ một cách tách biệt cho [NovelAI](/features/integrations/novelai/#image-generation)
và tất cả các model tạo ảnh khác. Ví dụ, bạn có thể dùng khóa NovelAI của riêng mình mà vẫn dùng các model Google của máy chủ. Các máy chủ yêu cầu khóa cá nhân sẽ chỉ hiển thị các model của chính bạn.

Để đăng ký thêm model khác, hãy chọn nhà cung cấp hoặc endpoint của nó trong `/providers` hoặc `/personal providers`
và chọn `+ Thêm model Hình ảnh mới`. Trong mục `Mục đích/mô tả`, hãy giải thích khi nào nên chọn model đó bằng tối đa 160 ký tự, chẳng hạn "Dùng để chỉnh sửa ảnh mà vẫn giữ nguyên khuôn mặt." Model trò chuyện sẽ nhận được nội dung này, vì vậy đừng đưa chi tiết riêng tư hay khóa vào đây. Đánh dấu model mới trong `Chuyển đổi model` khi bạn muốn Tomori tự chọn nó.

Tùy chọn `model` trên `/generate image` và `/novelai generate image` cho phép bạn dùng một model đã đăng ký tương thích một lần, ngay cả khi nó chưa được đánh dấu. Việc tạo ảnh thủ công ưu tiên một mặc định đã đánh dấu, sau đó đến model đã đánh dấu đầu tiên cho lệnh đó. Nếu chưa có model nào được đánh dấu, lệnh sẽ dùng mặc định đã lưu.

## Model quyết định
<!-- anchor: decision-models -->

Model quyết định là một danh mục riêng biệt trong `/providers` và `/personal providers`. Chúng trả lời các câu hỏi có định kiểu (có hoặc không, hoặc chọn một trong nhiều lựa chọn) bằng xác suất. Việc đăng ký không làm thay đổi model trò chuyện đang hoạt động. Chọn model Quyết định của máy chủ trong `/config` > `Model` > `Chuyển đổi model`. [Natural Nudges](/features/chatting-personality/natural-nudges/#active-nudges) sử dụng nó làm Trình kiểm tra gợi ý chủ động để biết khi nào cuộc trò chuyện phù hợp với sở thích của persona, trừ khi một trình kiểm tra khác được chọn trong `/config` > `Plugins` > `Natural Nudges`.

OpenRouter là nhà cung cấp gốc được hỗ trợ. Hãy lưu khóa của nó, mở menu thả xuống model và chọn `+ Thêm một model quyết định`. Nhập ID từ danh mục Quyết định đã được xác minh của nó. Danh mục toàn cầu duy trì một danh sách ngắn cho các nhu cầu khác nhau: Decider Flash V1.2 (mặc định, nhanh và chi phí thấp), Jev 1.14 (độ chính xác cao hơn), GPT-6 Luna Decisions (đầu vào lớn nhất) và Mercury Decide Free (thử nghiệm). Các vai trò này tuân theo những tính năng đã được ghi nhận; độ chính xác và các ngưỡng cần được thử nghiệm với câu hỏi của chính bạn. Việc kiểm tra danh mục hàng tuần sẽ đưa ra các mục mới để xem xét. Các đăng ký bổ sung thuộc về máy chủ hoặc chủ sở hữu cá nhân của chúng. Tính năng khám phá gốc cung cấp giới hạn đầu vào và giá đã được ghi nhận. Danh mục trò chuyện không thể thiết lập hỗ trợ Quyết định.

Đối với dịch vụ tùy chỉnh, chọn `Thêm endpoint tùy chỉnh mới`, sau đó chọn `Tương thích System One` hoặc `Tương thích OpenAI Decisions` trong `Độ tương thích API`. Lưu URL cơ sở API và thông tin xác thực Bearer tùy chọn. Menu thả xuống model của nó cung cấp `+ Thêm một model quyết định` và kế thừa giao thức đó. Nhập ID model đã được ghi nhận và giới hạn token đầu vào (tối thiểu 512). Jev, Laya và Kev sử dụng khả năng tương thích System One. Các endpoint tương thích trò chuyện và gốc Ollama hiện có không cung cấp hành động này.

Nguồn gốc thuần túy được chuẩn hóa thành `/v1`. Các phiên bản rõ ràng và tiền tố gateway vẫn được giữ nguyên: `https://decision.example.invalid/gateway/v1` gọi `/gateway/v1/systemone` cho System One hoặc `/gateway/v1/decisions` cho OpenAI Decisions. Khả năng truy cập sử dụng `GET <stored-base>/models` mà không gửi dữ liệu cuộc trò chuyện; điều này không chứng nhận khả năng của model. Các model tùy chỉnh được đăng ký thủ công từ tài liệu dịch vụ của chúng khi tính năng khám phá không thể thiết lập siêu dữ liệu tính năng cần thiết.

Mở đăng ký Quyết định đã lưu để chỉnh sửa. Các chỉnh sửa tùy chỉnh bảo toàn chính xác danh tính model và endpoint của nó. Chọn `Xóa đăng ký quyết định này` trong `Thao tác đăng ký` để xóa nó trong khi vẫn giữ lại kết nối và thông tin xác thực. Việc xóa nhà cung cấp hoặc endpoint chính của nó sẽ xóa các đăng ký của chủ sở hữu đó. Các chủ sở hữu khác giữ lại các mục được chia sẻ. Danh sách model phân trang sau 18 đăng ký có thể chỉnh sửa bằng các điều khiển trang hiện có.

Đăng ký và thông tin xác thực của nhà cung cấp vẫn nằm ngoài việc xuất và nhập persona/cấu hình. Đặt lại cấu hình sẽ giữ nguyên các đăng ký đã lưu; việc xóa mục cha sẽ dọn dẹp chúng một cách rõ ràng.

## Endpoint tùy chỉnh
<!-- anchor: custom-endpoints -->

Endpoint tùy chỉnh cho phép bạn đăng ký các dịch vụ self-hosting hoặc hỗ trợ proxy (Ollama, LM Studio, LiteLLM, vLLM, ComfyUI, TTS/STT cục bộ) dưới dạng gói nhà cung cấp được gắn nhãn.

- **Phạm vi máy chủ**: mở `/providers` để đăng ký và chỉnh sửa các endpoint máy chủ.
- **Phạm vi cá nhân**: mở `/personal providers` để xem danh mục mẫu cá nhân (xem [Cá nhân hóa](/features/knowledge/personalization/#your-own-providers)). Endpoint lời nói cá nhân không được chọn từ `/personal config`.

Nhãn là tên menu giao diện người dùng và nhóm các khả năng trong một gói khi chúng chia sẻ một URL endpoint. Nó không bao giờ được gửi đến dịch vụ từ xa. Khả năng được phân phát từ các URL khác nhau cần có nhãn riêng biệt.

Để thêm endpoint tùy chỉnh:

1. Trong `/providers`, chọn `+ Thêm endpoint tùy chỉnh mới`.
2. Chọn khả năng tương thích API và lưu kết nối. Việc lưu chuẩn bị các khả năng được giao thức đó hỗ trợ mà không cần đăng ký bất kỳ model nào.
3. Chọn endpoint mới và sử dụng model thả xuống của nó để đăng ký mã và khả năng chính xác của model. Việc thêm một model sẽ kích hoạt nó cho khả năng đó.
4. Sử dụng cùng một danh sách thả xuống để đính kèm nhiều model hơn hoặc chỉnh sửa các đăng ký hiện có. Các model văn bản khai báo các khả năng của chính chúng ở dạng đó và các model hình ảnh khai báo các chế độ yêu cầu mà chúng hỗ trợ.

Đối với TTS và STT, hãy đăng ký endpoint và các model của nó trong `/providers`, sau đó chọn và kích hoạt endpoint trong `/config` > `Model` > `Chuyển đổi model`. Endpoint giọng nói và phiên âm tùy chỉnh chỉ dành cho máy chủ.

Khả năng tương thích của API xác định đường dẫn yêu cầu và tải trọng mà dịch vụ triển khai, do đó, nó cũng xác định khe cắm khả năng nào mà kết nối chuẩn bị. Việc đăng ký model chính xác cho các vị trí đó là một bước riêng biệt vì giao thức không thể được suy ra một cách đáng tin cậy chỉ từ URL endpoint.

Chế độ `Endpoint tùy chỉnh` của `/setup` thực hiện hai bước tương tự bên trong trình hướng dẫn: `Cấu hình kết nối` lưu khả năng tương thích, nhãn, URL và mã thông báo xác thực tùy chọn của API đằng sau kiểm tra khả năng tiếp cận và `Cấu hình model văn bản` đăng ký model văn bản chính xác và các khai báo khả năng của nó. Nút model vẫn bị tắt cho đến khi kết nối xác thực và việc lưu lại kết nối sẽ xóa phần khai báo model vì các phần khai báo phụ thuộc vào khả năng tương thích API. Trình hướng dẫn tạo các hàng kết nối, nhà cung cấp đã lưu, model và model hoạt động cùng nhau khi bạn nhấn `Hoàn tất thiết lập`. Trình hướng dẫn chỉ đăng ký các mẫu văn bản; Các khả năng hình ảnh, video, TTS và STT được đăng ký trong `/providers`.

OpenCode Go (`https://opencode.ai/zen/go/v1`) và OpenCode Zen (`https://opencode.ai/zen/v1`) hoạt động như các endpoint tùy chỉnh tương thích với OpenAI. TomoriBot gửi cho họ ID phiên cho mỗi cuộc trò chuyện mà họ yêu cầu, bắt nguồn từ hàm băm của kênh và cá nhân, vì vậy không có ID Discord nào rời khỏi bot.

Đối với model văn bản tương thích OpenAI, hãy chọn **Định dạng yêu cầu văn bản** khi thêm hoặc sửa model. **Chat Completions** (mặc định) gửi yêu cầu tới `/chat/completions`. **Responses API** dùng `/responses`. Ví dụ, hai model có thể dùng chung `https://gateway.example/v1` và một khóa nhưng sử dụng định dạng khác nhau. Riêng danh sách model không thể cho bạn biết route nào hoạt động. Hãy kiểm tra xem dịch vụ của bạn có hỗ trợ định dạng đã chọn cùng sự kết hợp giữa công cụ và khả năng suy luận mà bạn cần hay không. Tomori không bao giờ tự chuyển định dạng để thử lại yêu cầu.

Các cài đặt **Tương thích Chat Completion** vẫn được lưu giữ trong lúc bạn dùng Responses và sẽ có hiệu lực trở lại nếu bạn chuyển về. Hãy thiết lập riêng phần gọi công cụ, đầu vào hình ảnh và đầu ra có cấu trúc cho từng định dạng.

Để biết hướng dẫn đầy đủ về cách chạy máy chủ cục bộ, hãy xem:

- [Thiết lập: LLM cục bộ](/self-hosting/local-endpoints/setup-local-llm/): Ollama, KoboldCPP, LM Studio, vLLM, LiteLLM.
- [Thiết lập: ComfyUI](/self-hosting/local-endpoints/setup-comfyui/): tạo hình ảnh và video cục bộ.
- [Thiết lập: ChatMock](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/): Tài khoản ChatGPT hoặc Codex CLI.

Đặt nhãn endpoint dễ nhận biết trong menu và báo cáo cuộc gọi thoại. Ví dụ, đặt nhãn máy chủ WhisperX là `whisperx`, chọn phiên âm tương thích OpenAI và nhập model máy chủ cung cấp, chẳng hạn `large-v3-turbo`. Một kết nối có thể nhóm các model dùng chung URL endpoint. Endpoint giọng nói và phiên âm tùy chỉnh chỉ dành cho máy chủ.

## Các nhà cung cấp được hỗ trợ
<!-- anchor: supported-providers -->

Nếu bạn không có phần cứng để lưu trữ các model của riêng mình, TomoriBot hỗ trợ nhiều dịch vụ đám mây. Không phải mọi tính năng đều có sẵn trên mọi nhà cung cấp.

### Nhà cung cấp LLM

| Nhà cung cấp | Truyền phát | Gọi công cụ | Nhập hình ảnh | Nhúng | Ghi chú |
|---|---|---|---|---|---|
| Google Gemini | ✅ | ✅ | ✅ | ✅ | Có sẵn các mẫu miễn phí |
| OpenRouter | ✅ | ✅ | ✅ | ✅ | Dùng tín dụng OpenRouter |
| Anthropic (API) | ✅ | ✅ | ✅ | - | Không phải Claude Code |
| NovelAI | ✅ | - | - | - | Model văn bản không thể sử dụng công cụ; xem [NovelAI](/features/integrations/novelai/) |
| NVIDIA NIM | ✅ | ✅ | ✅ | ✅ | Có sẵn các mẫu miễn phí |
| DeepSeek | ✅ | ✅ | - | - | - |
| Z.ai | ✅ | ✅ | ✅ | - | Model miễn phí; 🟡 ToS = chỉ dùng cho lập trình và tác nhân |
| Z.ai Coding | ✅ | ✅ | - | - | Gói đăng ký |
| Google Vertex AI | ✅ | ✅ | ✅ | ✅ | Bao gồm phiên bản Express 'miễn phí' |
| Codex CLI (thông qua ChatMock) | ✅ | ✅ | ✅ | - | [Thiết lập](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/) |

### Tạo hình ảnh

| Nhà cung cấp | Chuyển văn bản thành hình ảnh | Chuyển hình ảnh thành hình ảnh | Inpainting | Ghi chú |
|---|---|---|---|---|
| Google | ✅ | ✅ | - | - |
| OpenRouter | ✅ | ✅ | - | - |
| NovelAI | ✅ | ✅ | ✅ | Hỗ trợ ảnh tham chiếu và inpainting tùy thuộc vào [phiên bản model](/features/integrations/novelai/#image-generation). |
| NVIDIA | ✅ | - | - | Chỉ chuyển văn bản thành hình ảnh |
| Z.ai | ✅ | - | - | - |

Đây là các tính năng mặc định. Trong `Tính năng hình ảnh`, chỉ đánh dấu các chế độ mà model và API của nó hỗ trợ. Những cài đặt này quyết định các tùy chọn mà Tomori có thể dùng với model đó.

Đối với model tùy chỉnh tương thích OpenAI tạo hình ảnh qua `/chat/completions`, hãy chỉnh sửa model hình ảnh trong endpoint của nó tại `/providers` hoặc `/personal providers`. Đặt `Định dạng yêu cầu hình ảnh` thành `Chat Completions`. Định dạng Images API chuyển tỷ lệ đã chọn thành kích thước pixel, chẳng hạn `1024x1024` cho hình vuông. Endpoint có thể giới hạn các kích thước được chấp nhận.

Khi bật `Hình ảnh tham chiếu`, định dạng Images API gửi hình ảnh tham chiếu tới `/images/edits` dưới dạng JSON, theo cách của OpenAI. Máy chủ chỉ chấp nhận hình ảnh tham chiếu dưới dạng tệp tải lên không thể dùng hình ảnh tham chiếu với định dạng này.

### Tạo video

| Nhà cung cấp | Chuyển văn bản thành video | Chuyển hình ảnh thành video | Ghi chú |
|---|---|---|---|
| Google | ✅ | ✅ | Thăm dò kết quả không đồng bộ |
| OpenRouter | ✅ | ✅ | Thăm dò kết quả không đồng bộ |
| Z.ai | ✅ | ✅ | Thăm dò kết quả không đồng bộ |

### Giọng nói và âm thanh
<!-- anchor: voice-and-audio -->

| Nhà cung cấp | Chuyển văn bản thành giọng nói | Chuyển giọng nói thành văn bản |
|---|---|---|
| ElevenLabs | Voice Clone (`eleven_v4`, `eleven_v4_turbo`, `eleven_v3`, `eleven_multilingual_v2`) | ✅ (`scribe_v3`, `scribe_v2`) |
| Google Gemini | Thiết kế giọng đọc | ✅ |
| Vertex AI (tiêu chuẩn, toàn cầu) | Thiết kế giọng đọc | ✅ |
| OpenRouter Fish | Sao chép giọng đọc | Không |
| OpenRouter Seed Audio, Qwen-Audio-3.1-TTS Next | Thiết kế giọng đọc | Không |
| Các model phiên âm OpenRouter | Không | ✅ |

Trên OpenRouter, model mặc định là Fish S3 Pro cho chế độ `Sao chép giọng đọc` và Seed Audio 1.0 cho chế độ `Thiết kế giọng đọc`. Để thêm model khác, mở OpenRouter trong `/providers` hoặc `/personal providers`, chọn `+ Thêm model Giọng nói mới` rồi nhập chính xác ID của model trong danh mục giọng nói của OpenRouter. Khi bạn lưu, TomoriBot sẽ dùng model đó cho chế độ bạn chọn.

- Chọn `Sao chép giọng đọc` nếu model nhận bản ghi âm tham chiếu. Chọn `Thẻ trong ngoặc vuông` cho các gợi ý biểu cảm như `[laughs]`. Nếu model còn hỗ trợ cú pháp như `<whisper>just these words</whisper>`, chọn `Thẻ trong ngoặc vuông + thẻ đôi`. Chọn `Emoji` nếu model dùng emoji để biểu đạt cảm xúc hoặc `Thuần văn bản` để bỏ mọi gợi ý.
- Chọn `Thiết kế giọng đọc` nếu model nhận mô tả giọng đọc, chỉ dẫn cách đọc và kịch bản trong cùng một prompt. Model yêu cầu giọng có sẵn có thể đọc thành tiếng cả phần mô tả. Với Qwen Next và các model bạn tự thêm, toàn bộ prompt dài tối đa 1.100 ký tự.

Các model tích hợp sẵn dùng định dạng kịch bản riêng và yêu cầu đúng chế độ ghi trong bảng.

#### ElevenLabs
<!-- anchor: elevenlabs -->

ElevenLabs cung cấp giọng đọc trên đám mây và phiên âm. Thêm khóa trong `/providers` sẽ chọn
`eleven_v4` cho Sao chép giọng đọc, và `scribe_v3` cho Chuyển giọng nói thành văn bản khi chưa có model nào khác phiên âm.

| Model | Công dụng |
|---|---|
| `eleven_v4` | Mặc định, thể hiện chỉ dẫn trong ngoặc như `[whispers]` |
| `eleven_v4_turbo` | Nhanh hơn và dùng một nửa số credit mỗi ký tự |
| `eleven_v3` | Thể hiện chỉ dẫn trong ngoặc |
| `eleven_multilingual_v2` | Cho giọng được tinh chỉnh trước v3. Xóa chỉ dẫn trong ngoặc trước khi đọc |

| Để | Làm như sau |
|---|---|
| Cho persona dùng giọng ElevenLabs | Gán giọng trong `/config` > `Persona` > `Giọng nói` |
| Sao chép một mẫu giọng đã lưu | Gán mẫu từ thư viện giọng và chọn ElevenLabs cho Sao chép giọng đọc |
| Nhập một Instant Voice Clone có sẵn | Chọn một model Sao chép giọng đọc của ElevenLabs, rồi mở `/config` > `Model` > `Tham số & Giọng đọc TTS` > `Nhập từ ElevenLabs` |
| Dùng tài khoản của riêng bạn | Thêm khóa trong `/personal providers` và chọn model trong `/personal config` |
| Dừng yêu cầu trên tài khoản máy chủ | Xóa khóa trong `/providers` |

Khi sao chép một mẫu, yêu cầu đầu tiên sẽ tạo một giọng trên tài khoản có khóa đang được dùng. Việc này cần
Instant Voice Cloning và một vị trí giọng trống. Các persona dùng chung mẫu sẽ dùng lại giọng sao chép đó, và
chủ tài khoản có thể tải clip từ ElevenLabs. Việc nhập cần một giọng sao chép thuộc tài khoản ElevenLabs của
máy chủ và ghép các clip của nó thành một mẫu thư viện mà các model Sao chép giọng đọc khác cũng dùng được.

Giọng persona thuộc tài khoản khác dùng khóa máy chủ khi bật dự phòng máy chủ. Sau khi bạn chuyển sang
model Sao chép giọng đọc khác, persona vẫn giữ giọng ElevenLabs nếu model mới không đọc được mẫu hoặc mô tả
của persona.

Công cụ giọng nói cục bộ được đề cập trong [Tự lưu trữ](/self-hosting/). Để biết tính năng tìm kiếm trên web và đọc URL tích hợp, hãy xem [Công cụ & tiện ích mở rộng](/features/capabilities/tools-and-extensions/web-search/).
