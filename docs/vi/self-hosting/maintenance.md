---
title: "Bảo trì và sao lưu"
sidebar:
  order: 5
aiGenerated: true
---

Quản lý instance TomoriBot self-hosting của bạn bằng các script CLI để cập nhật code, sao lưu hoặc khôi phục dữ liệu,
xoay vòng khóa mã hóa và kiểm tra cài đặt. Chạy các lệnh này từ terminal trên máy chủ hoặc môi trường Docker
của bạn. Để xuất và xóa dữ liệu trong Discord, hãy xem [Xử lý dữ liệu](/features/knowledge/data-handling/).

TomoriBot áp dụng các migration cơ sở dữ liệu đang chờ xử lý khi khởi động. Một số migration có thể xóa dữ liệu và không tự động
rollback, vì vậy hãy sao lưu trước khi cập nhật hoặc chuyển đổi nhánh.

## Các script bảo trì

| Lệnh | Mô tả |
|---|---|
| `bun run setup` | Mở trình hướng dẫn thiết lập cho bản cài đặt cơ bản và các module tùy chọn. |
| `bun run update` | Sao lưu trước, sau đó kéo code mới nhất và cài đặt các phần phụ thuộc, hình ảnh preset, đoạn giọng nói và phông chữ. |
| `bun run backup` | Tạo một bundle trong `backups/` chứa bản dump cơ sở dữ liệu và siêu dữ liệu phiên bản mã hóa bắt buộc. Các secret được giữ riêng biệt. |
| `bun run restore-backup` | Khôi phục cơ sở dữ liệu bằng các khóa mã hóa được cung cấp riêng biệt (`--latest` hoặc `--from backups/<dir>`). |
| `bun run backup:personas` | Chỉ xuất các persona, kèm theo bộ nhớ máy chủ, trên tất cả các máy chủ. Nhập lại bằng `/persona import`. Lệnh này không thể khôi phục cơ sở dữ liệu. |
| `bun run nuke-db` | Xóa tất cả các bảng (khởi động bot sau đó để khởi tạo lại). |
| `bun run purge-commands` | Xóa tất cả các lệnh slash Discord đã đăng ký. |
| `bun run rotate-keys --bot-stopped` | Mã hóa lại tất cả các trường đã mã hóa sang phiên bản khóa hiện tại. |
| `bun run env-doctor` | Kiểm tra cấu hình ở chế độ chỉ đọc: liệt kê các mục `.env` không có mã nào đọc (chỉ tên, không bao giờ hiển thị giá trị) và nơi từng biến được sử dụng. |

| Lệnh | Cần có trên máy chủ |
|---|---|
| `bun run backup`, `bun run update` | `pg_dump` trong PATH |
| `bun run restore-backup` | `psql` trong PATH |
| `bun run update --docker` | Bun, Git và Docker. Bản sao lưu chạy trong container, nên không cần công cụ PostgreSQL |

Đối với avatar cục bộ, hãy giữ lại các webhook do TomoriBot quản lý. Việc xóa chúng sẽ khiến bot không thể chỉnh sửa các tin nhắn
webhook cũ hơn.

## Cập nhật

Dừng bot đang chạy, ghi lại commit hiện tại bằng `git rev-parse HEAD`, sau đó chạy trình cập nhật sao lưu
trước:

```sh
bun run update
```

- Trình cập nhật sao lưu cơ sở dữ liệu, kéo code và cài đặt các phần phụ thuộc cùng tài nguyên. Hãy sao lưu riêng media và
  khóa mã hóa.
- Thêm `--build` nếu bạn chạy từ `dist/`. Đối với Compose, hãy xem
  [Docker Compose](/self-hosting/docker-compose/#maintenance-updating-and-backups).
- Thử nghiệm các nhánh trên một cơ sở dữ liệu riêng biệt, vì chuyển đổi ngược lại không hoàn tác các migration.
- Nếu một migration thất bại, hãy giữ bot ở trạng thái dừng, kiểm tra log và làm theo
  [các bước khôi phục](#database-backups-and-recovery-keys) trước khi quay về phiên bản trước.

### Các thay đổi về môi trường

- Chạy `bun run env-doctor` để tìm các cài đặt không sử dụng trong `.env`.
- Cooldown của lệnh sử dụng `COMMAND_COOLDOWN_SCALE` (mặc định `1`; `0` sẽ tắt cooldown).
- Các máy chủ TTS cục bộ không còn chấp nhận cài đặt bearer-token trước đây, và mỗi engine sử dụng cài đặt cổng
  riêng. Hãy xem lại [Truy cập mạng](/self-hosting/local-endpoints/text-to-speech/#network-access)
  trước khi mở chúng ra ngoài máy của bạn.

## Sao lưu

```sh
bun run backup
```

Các bundle được lưu trong `backups/` hoặc `TOMORI_BACKUP_DIR`. Với Docker Compose:

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run backup
docker compose start tomoribot
```

Compose gắn kết thư mục `backups/` của máy chủ lưu trữ vào trong container, nên các bundle được ghi ra máy chủ lưu trữ.

| Dữ liệu | Có trong bundle cơ sở dữ liệu | Cách sao lưu |
|---|---|---|
| Cơ sở dữ liệu và các phiên bản mã hóa bắt buộc | Có | `bun run backup` |
| `.env` và khóa mã hóa | Không | Giữ mọi phiên bản khóa trong bộ lưu trữ được bảo vệ. Thông tin xác thực được mã hóa bằng một khóa đã mất sẽ không thể khôi phục |
| Media cục bộ trong `data/` (avatar, mẫu giọng nói, `data/custom-expressions/`) | Không | Sao chép thư mục và khôi phục về cùng đường dẫn |
| Biểu cảm trên GCS hoặc S3 | Không | Sao lưu các đối tượng `custom-expressions/` và khôi phục chúng về cùng bucket |
| Biểu cảm dạng liên kết | Không | Chúng phụ thuộc vào máy chủ bên ngoài của chúng |

Các bundle chứa dữ liệu riêng tư, vì vậy hãy bảo vệ chúng. Các bundle cũ hơn có thể chứa secret trong `config.env`.
Quá trình khôi phục không nạp tệp này: hãy tự kiểm tra riêng tư và cung cấp các khóa thông qua nguồn secret thông thường của bạn.

### Sao lưu tự động

Ngoài môi trường production, quá trình khởi động sẽ tạo bản sao lưu khi phiên bản bot thay đổi hoặc bản sao lưu mới nhất
cũ hơn khoảng thời gian đã đặt. Docker Compose thực hiện việc này bên trong container ứng dụng.

| Biến | Mặc định | Tác dụng |
|---|---|---|
| `TOMORI_AUTO_BACKUP_ENABLED` | `true` | `false` sẽ tắt sao lưu tự động |
| `TOMORI_AUTO_BACKUP_INTERVAL_HOURS` | `24` | Độ tuổi tối thiểu của bản sao lưu mới nhất trước khi tạo bản mới |
| `TOMORI_AUTO_BACKUP_MAX` | `5` | Số bản sao lưu được giữ lại |

Các bản sao lưu tự động không bao gồm media hoặc khóa mã hóa.

## Sao lưu cơ sở dữ liệu và khóa khôi phục
<!-- anchor: database-backups-and-recovery-keys -->

Để khôi phục một bản sao lưu đáng tin cậy:

1. Dừng mọi instance của bot. Cấu hình cơ sở dữ liệu đích, Discord token và các khóa mã hóa gốc.
2. Cài đặt `psql` và các extension cơ sở dữ liệu bắt buộc, bao gồm cả `pgvector`. Tài khoản cơ sở dữ liệu
   phải có quyền bật `pgcrypto`, hoặc quản trị viên phải bật extension này trước.
3. Chạy `bun run restore-backup --latest` hoặc `bun run restore-backup --from "backups/<bundle-directory>"`.
   Kiểm tra đích và xác nhận các lời nhắc. Quá trình khôi phục sẽ kiểm tra các khóa trước khi thực thi các lệnh SQL mang tính phá hủy.
4. Chạy `bun run audit-keys` và `bun run rotate-keys --dry-run` trước khi khởi động lại. Nếu thông tin xác thực cần
   migration, hãy chạy `bun run rotate-keys --bot-stopped` và audit lại.

Nếu khôi phục thất bại, hãy giữ bot ở trạng thái dừng: các câu lệnh SQL trước đó có thể đã làm thay đổi cơ sở dữ liệu.

Với Docker Compose:

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run restore-backup --latest
docker compose up -d
```

## Xoay vòng khóa mã hóa
<!-- anchor: rotating-encryption-keys -->

1. Sao lưu cơ sở dữ liệu và lưu giữ tất cả các khóa hiện có trong bộ lưu trữ được bảo vệ. Hãy thử nghiệm khôi phục trên một
   cơ sở dữ liệu dùng một lần trước khi ngừng sử dụng bất kỳ khóa nào.
2. Tạo một khóa mới bằng `openssl rand -base64 32`. Thêm khóa đó vào nguồn secret của bot dưới dạng
   `CRYPTO_SECRET_V<version>` và chọn khóa bằng `CRYPTO_SECRET_CURRENT`. Giữ lại các phiên bản cũ hơn;
   `CRYPTO_SECRET` là V1.
3. Dừng mọi instance bot và các tiến trình ghi thông tin xác thực. Sử dụng cùng một nguồn secret và cài đặt cơ sở dữ liệu
   như bot; các script trên production cũng cần `RUN_ENV=production`.
4. Chạy `bun run audit-keys` và `bun run rotate-keys --dry-run`. Cả hai đều phải thành công trước khi tiếp tục.
5. Chạy `bun run rotate-keys --bot-stopped`, sau đó chạy `bun run audit-keys`. Nếu một trong hai thất bại, hãy giữ bot
   ở trạng thái dừng và giữ sẵn tất cả các phiên bản khóa trong khi bạn khắc phục lỗi.
6. Thử nghiệm cơ sở dữ liệu dùng một lần đã được khôi phục với khóa hiện tại được giữ lại. Thử nghiệm các bản sao lưu cũ hơn với
   các khóa lưu trữ của chúng trước khi xóa các phiên bản cũ khỏi nguồn secret đang hoạt động. Giữ các khóa đã lưu trữ
   chừng nào các bản sao lưu của chúng còn tồn tại, sau đó khởi động lại bot.

`--bot-stopped` ghi nhận xác nhận của bạn; nó không thể phát hiện một instance khác đang chạy hoặc xóa cache
thông tin xác thực của instance đó.

## Dọn dẹp API key không hoạt động
<!-- anchor: inactive-api-key-cleanup -->

Đặt `API_KEY_INACTIVITY_DAYS` thành một số nguyên dương và khởi động lại bot để xóa các API key đã lưu
không được sử dụng. Để trống để giữ lại chúng.

```dotenv
API_KEY_INACTIVITY_DAYS=90
```

- **Thế nào là sử dụng:** mọi yêu cầu đã xác thực, kể cả các phản hồi thất bại từ nhà cung cấp. Các khóa chưa từng được
  sử dụng sẽ tính tuổi từ thời điểm thêm vào hoặc thay thế. Các khóa hiện có nhận toàn bộ khoảng thời gian gia hạn khi tính năng theo dõi
  được cài đặt lần đầu.
- **Bật sau này:** việc theo dõi vẫn chạy khi tính năng xóa bị tắt, nên bật cài đặt này có thể
  xóa ngay các khóa đã ngừng hoạt động từ trước.
- **Khi nào chạy:** khi khởi động và hằng giờ, theo các đợt có giới hạn trên tiến trình chính.
- **Phạm vi áp dụng:** API key của máy chủ, cá nhân, khóa xoay vòng bổ sung và dịch vụ tùy chọn. Cài đặt model đã lưu
  vẫn được giữ nguyên, và một khóa xoay vòng bổ sung đủ điều kiện có thể thay thế khóa chính đã hết hạn. Thông tin xác thực
  của máy chủ lưu trữ như Vertex ADC không bị ảnh hưởng.
- **Khôi phục dịch vụ:** nhập lại khóa trong `/providers` hoặc `/personal providers`. Model giọng nói có thể
  cần được chọn lại.

Việc xóa không thu hồi khóa tại nhà cung cấp của khóa đó hoặc xóa khóa khỏi các bản sao lưu đã giữ lại. Hãy thu hồi các khóa bị xâm phạm
trong bảng điều khiển của nhà cung cấp, và tự xóa các tài nguyên phía nhà cung cấp như giọng nói đã tạo.

## Cài đặt lại sạch sẽ

`bun run nuke-db` xóa tất cả các bảng. Việc khởi động bot sau đó sẽ khởi tạo lại schema, seed dữ liệu và
migration từ đầu. Không bao giờ chạy lệnh này mà không có một bản `bun run backup` mới, để bạn vẫn có thể rollback.
