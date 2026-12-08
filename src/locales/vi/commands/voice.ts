export default {
  voice: {
    description: `Vào kênh thoại để trò chuyện với mình (thử nghiệm).`,
    join: {
      description: `Bắt đầu cuộc gọi trong kênh thoại của bạn hoặc chuyển cuộc gọi đang diễn ra`,
      guild_only_title: `Chỉ dùng trong máy chủ`,
      guild_only_description: `Bạn chỉ có thể trò chuyện bằng giọng nói trong máy chủ.`,
      not_in_voice_description: `Hãy vào một kênh thoại rồi chạy lại lệnh này.`,
      failed_description: `Mình không kết nối được với kênh thoại. Hãy kiểm tra xem mình có quyền Kết nối và Nói trong kênh đó không, rồi xem nhật ký bot để biết thêm chi tiết.`,
      success_title: `Đang nghe`,
      success_description: `Mình đang nghe trong {room}.`,
    },
    say: {
      description: `Gõ lời thoại để trò chuyện mà không cần micrô`,
      text_description: `Nội dung bạn muốn nói trong kênh thoại hiện tại`,
      unavailable_title: `Hãy vào cùng kênh thoại với mình`,
      unavailable_description: `Hãy vào cùng kênh thoại với mình. Nếu cần, dùng /voice join để mời mình vào kênh của bạn.`,
      empty_title: `Tin nhắn trống`,
      empty_description: `Hãy nhập nội dung có ít nhất một ký tự khác dấu cách.`,
      success_title: `Đã gửi lượt nói`,
    },
    leave: {
      description: `Kết thúc cuộc gọi nếu bạn đang tham gia hoặc có quyền điều hành`,
      success_title: `Đã ngắt kết nối thoại`,
      success_description: `Mình đã rời kênh thoại.`,
      not_connected_title: `Chưa kết nối`,
      not_connected_description: `Mình chưa kết nối với kênh thoại nào trong máy chủ này.`,
    },
  },
};
