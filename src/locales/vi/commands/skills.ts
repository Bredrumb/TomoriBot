export default {
  skills: {
    description: "Quản lý các prompt đã lưu cho máy chủ này. Cần quyền Quản lý máy chủ.",
    add: {
      description: "Lưu kỹ năng mới cho máy chủ này.",
      title: "Thêm kỹ năng",
    },
    edit: {
      description: "Đổi tên, prompt hoặc điều kiện để mình dùng kỹ năng.",
      skill_description: "Chọn kỹ năng cần sửa.",
      title: "Sửa kỹ năng",
    },
    remove: {
      description: "Chọn các kỹ năng cần xóa khỏi máy chủ.",
      title: "Xóa kỹ năng",
      label: "Kỹ năng cần giữ lại",
      instructions: "Bỏ chọn những kỹ năng bạn muốn xóa. Bạn có thể xem lại lựa chọn trước khi xóa.",
      confirm_title: "Xóa các kỹ năng này?",
      confirm_description:
        "Mọi người trên máy chủ này sẽ mất quyền dùng các kỹ năng sau. Bạn có thể khôi phục chúng từ tệp xuất cấu hình đã lưu.\n\n{names}",
      confirm: "Xóa kỹ năng",
      cancel: "Hủy",
      unchanged_title: "Không có thay đổi nào",
      unchanged_description: "Bạn đã giữ lại tất cả kỹ năng.",
      success_title: "Đã xóa kỹ năng",
      success_description:
        "Đã xóa các kỹ năng sau khỏi máy chủ này. Để khôi phục, hãy nhập tệp xuất cấu hình có chứa các kỹ năng này.\n\n{names}",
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
      "Máy chủ này lưu được tối đa {limit} kỹ năng. Hãy dùng `/skills remove` để xóa bớt một kỹ năng trước khi thêm kỹ năng mới.",
    duplicate_title: "Tên đã được sử dụng",
    duplicate_description: "Chọn tên khác hoặc cập nhật kỹ năng này bằng `/skills edit`.",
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
      settle: {
        name: "Phân xử giúp mình",
        prompt:
          "Cân nhắc công bằng lý lẽ của từng bên trong cuộc tranh luận hiện tại. Đưa ra phán quyết theo đúng tính cách nhân vật và giải thích điều gì khiến bạn nghiêng về một bên. Nếu chưa thể quyết định, hãy nói rõ còn thiếu thông tin gì.",
      },
      hot_take: {
        name: "Ý kiến trái chiều",
        prompt:
          "Nêu một quan điểm bất ngờ, phù hợp với tính cách của bạn. Đưa ra lý lẽ ngắn gọn để bảo vệ quan điểm ấy. Dùng chủ đề bên dưới. Nếu để trống, hãy chọn chủ đề mọi người đang bàn.\n\n{input}",
      },
      previously: {
        name: "Ở tập trước...",
        prompt:
          "Kể lại những chuyện vừa xảy ra như lời dẫn mở đầu một tập phim truyền hình. Kết thúc ở một tình tiết gây hồi hộp dựa trên những gì thực sự đã xảy ra.",
      },
      twist: {
        name: "Bước ngoặt bất ngờ",
        prompt:
          "Thêm một diễn biến bất ngờ nhưng hợp lý vào cảnh nhập vai hiện tại. Giữ mạch truyện nhất quán và để người tham gia tự quyết định cách phản ứng.",
      },
      quest: {
        name: "Nhiệm vụ phụ",
        prompt:
          "Nghĩ ra một thử thách ngắn và vui lấy cảm hứng từ cuộc trò chuyện này. Đặt tên cho nhiệm vụ, đưa ra một mục tiêu để cả nhóm cùng thử sức và nghĩ ra một phần thưởng tưởng tượng.",
      },
    },
  },
};
