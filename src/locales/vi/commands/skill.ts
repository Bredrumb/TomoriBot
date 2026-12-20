export default {
  skill: {
    description: "Chạy kỹ năng đã lưu trên máy chủ cho đoạn trò chuyện gần đây.",
    skill_description: "Chọn kỹ năng đã lưu trên máy chủ này hoặc nhập đầy đủ tên kỹ năng.",
    choice_separator: ": ",
    persona_description: "Chọn một persona hoặc để trống để tự động chọn.",
    input_description: "Nhập văn bản để kỹ năng xử lý hoặc chỉ dẫn thêm cho lần trả lời này.",
    input_required_title: "Kỹ năng này cần nội dung đầu vào",
    input_required_description: "Chạy lại `/skill` và nhập nội dung vào trường `input`.",
    prompt_too_long_title: "Prompt của kỹ năng quá dài",
    prompt_too_long_description:
      "Hãy nhập nội dung ngắn hơn. Prompt đã lưu chèn nội dung bạn nhập nhiều lần nên tổng độ dài vượt quá 4.000 ký tự.",
    success_title: "Đã bắt đầu chạy kỹ năng",
    success_description: "Đang chạy **{skill}** cho đoạn trò chuyện gần đây.",
    no_messages_description: "Hãy gửi một tin nhắn trong kênh này trước khi chạy `/skill`.",
    cooldown_active: "Hãy đợi **{seconds}** giây trước khi dùng lại `/skill`. Tin nhắn cũng dùng chung cooldown này.",
    channel_not_whitelisted:
      "Bạn chỉ có thể chạy `/skill` trong các kênh mà máy chủ cho phép vai trò của bạn sử dụng lệnh này.",
    persona_access_blocked:
      "Với quyền whitelist và cài đặt spotlight cá nhân hiện tại, bạn không thể dùng `/skill` với persona nào trong kênh này.",
    persona_blocked_description:
      "{bot} đã chặn bạn nên hiện giờ bạn không thể dùng `/skill` để yêu cầu {bot} trả lời. Lệnh chặn sẽ hết hiệu lực {time}.",
  },
};
