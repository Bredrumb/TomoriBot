export default {
  comment: {
    description: `发送一条在聊天里可见、但不会进入上下文的评论嵌入。`,
    content_description: `评论的文字内容。`,
    invalid_channel_title: `频道无效`,
    invalid_channel_description: `这条指令只能在服务器文字频道或子区里使用。`,
    send_unavailable_title: `无法发布评论`,
    send_unavailable_description: `请换一个我可以发送嵌入的频道，或让服务器管理员检查我的频道权限和子区访问权限。`,
    footer: `由 {user} 评论，不会进入上下文`,
    success_title: `评论已发布`,
    success_description: `你的评论已发布在这个频道里。`,
  },
};
