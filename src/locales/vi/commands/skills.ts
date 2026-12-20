export default {
  skills: {
    description: "Quản lý các prompt đã lưu cho máy chủ này. Cần quyền Quản lý máy chủ.",
    manage: {
      description: "Xem, thêm, sửa hoặc xóa kỹ năng của máy chủ này.",
      title:
        "[Kỹ năng của máy chủ](https://docs.tomoribot.app/vi/features/chatting-personality/chatting-and-triggers/#server-skills)",
      select: "Chọn một kỹ năng để xem trước prompt hoặc thêm kỹ năng mới.",
      full: "Chọn một kỹ năng để xem trước prompt. Bạn cần xóa bớt một kỹ năng trước khi thêm kỹ năng mới.",
      empty: "Thêm kỹ năng để thành viên có thể chạy bằng `/skill`.",
      add: "+ Thêm kỹ năng",
      manual: "Chỉ chạy thủ công bằng `/skill`.",
      unchanged: "Kỹ năng này đã có các cài đặt đó.",
      stale: "Danh sách đã thay đổi hoặc biểu mẫu đã hết hạn. Hãy chọn lại kỹ năng.",
      unavailable: "Mình không tải được danh sách kỹ năng của máy chủ này. Bạn thử lại nhé.",
      retry: "Thử lại",
    },
    add: {
      title: "Thêm kỹ năng",
    },
    edit: {
      title: "Sửa kỹ năng",
    },
    remove: {
      title: "Xóa kỹ năng",
      confirm_title: "Xóa `{name}`?",
      confirm_description:
        "Sau khi xóa, không ai trên máy chủ còn dùng được kỹ năng này. Bạn có thể khôi phục từ tệp xuất cấu hình có chứa kỹ năng đó.",
      cancel: "Hủy",
      success_title: "Đã xóa kỹ năng",
      success_description: "Đã xóa `{name}`. Để khôi phục, hãy nhập tệp xuất cấu hình có chứa kỹ năng này.",
    },
    name: "Tên kỹ năng",
    name_placeholder: "Biên dịch viên",
    purpose: "Khi nào nên dùng",
    purpose_description: "Mô tả khi nào mình có thể tự chọn kỹ năng này. Để trống nếu chỉ muốn dùng qua /skill.",
    purpose_placeholder: "Khi có người nhờ dịch sang tiếng Anh.",
    prompt: "Prompt cần chạy",
    prompt_placeholder: "Dịch {input} sang tiếng Anh. Giữ nguyên giọng điệu của bản gốc.",
    hint: "Đặt `{input}` ở chỗ bạn muốn chèn nội dung nhập qua `/skill`. Ví dụ, `Dịch {input} sang tiếng Anh.` sẽ thành `Dịch bonjour sang tiếng Anh.` khi bạn nhập `bonjour`.\n\nNếu bạn không nhập gì, phần `{input}` sẽ để trống. Nếu prompt không có `{input}`, mình sẽ thêm nội dung bạn nhập vào cuối prompt.",
    server_only_title: "Kỹ năng của máy chủ",
    server_only_description: "Hãy dùng lệnh này trong một máy chủ.",
    empty_title: "Chưa có kỹ năng nào",
    empty_description: "Hãy nhờ người quản lý máy chủ thêm kỹ năng cho máy chủ này.",
    stale_title: "Danh sách kỹ năng đã thay đổi",
    stale_description: "Hãy chạy lại lệnh và chọn từ danh sách mới nhất.",
    invalid_title: "Kiểm tra lại kỹ năng",
    invalid_description:
      "Nhập tên và prompt. Viết tên và gợi ý sử dụng mỗi mục trên một dòng. Các tên dạng `skill:123` dành riêng cho hệ thống.",
    limit_title: "Đã đạt giới hạn số kỹ năng",
    limit_description:
      "Máy chủ này lưu được tối đa {limit} kỹ năng. Hãy xóa bớt một kỹ năng trước khi thêm kỹ năng mới.",
    duplicate_title: "Tên đã được sử dụng",
    duplicate_description: "Chọn tên khác hoặc sửa kỹ năng đã có.",
    saved_title: "Đã lưu kỹ năng",
    saved_description: "Giờ đây thành viên có thể chạy `{name}` bằng `/skill`.",
    starters: {
      catch_up: {
        name: "Kể mình nghe với",
        prompt:
          "Tóm tắt cuộc trò chuyện gần đây bằng vài gạch đầu dòng ngắn gọn để người mới vào theo kịp. Nêu chủ đề chính, những điều đã quyết định và những gì còn bỏ ngỏ. Chỉ dùng thông tin bạn thấy trong kênh này.",
      },
      explain: {
        name: "Giải thích cho bé năm tuổi",
        prompt:
          "Giải thích chủ đề bên dưới. Nếu để trống, hãy giải thích chủ đề mọi người đang bàn. Dùng từ ngữ đời thường, một phép so sánh quen thuộc và một ví dụ cụ thể. Hãy coi như người nghe chưa biết gì về chủ đề này.\n\n{input}",
      },
      advocate: {
        name: "Thử phản biện",
        prompt:
          "Hãy phản biện luận điểm chính đang được thảo luận. Chỉ ra giả định thiếu cơ sở nhất, đưa ra lý lẽ phản bác hợp lý và thuyết phục nhất rồi gợi ý cách cải thiện ý tưởng ban đầu. Luôn giữ đúng vai.",
      },
      fact_check: {
        name: "Kiểm chứng thông tin",
        prompt:
          "Kiểm chứng nhận định bên dưới. Nếu để trống, hãy kiểm chứng nhận định về sự thật gần nhất trong cuộc trò chuyện. Tìm kiếm trên web trước nếu có thể. Cho biết nhận định đó chính xác, gây hiểu lầm hay sai sự thật, giải thích lý do trong vài câu và nêu mức độ chắc chắn của bạn. Luôn giữ đúng vai.\n\n{input}",
      },
    },
  },
};
