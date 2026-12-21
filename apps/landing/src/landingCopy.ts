interface LandingFeatureCopy {
  title: string;
  description: string;
}

export interface LandingCopy {
  title: string;
  description: string;
  heading: string;
  tagline: readonly [before: string, emphasis: string, after: string];
  menu: string;
  featureLink: string;
  docs: string;
  community: string;
  developmentStatus: string;
  readDocs: string;
  invite: string;
  viewGitHub: string;
  language: string;
  dark: string;
  light: string;
  home: string;
  links: string;
  supportKofi: string;
  supportPatreon: string;
  showcase: string;
  previous: string;
  next: string;
  chooseFeature: string;
  viewFeature: string;
  galleryInstruction: string;
  zoom: string;
  close: string;
  languagesHeading: (count: number) => string;
  documentationLanguages: string;
  heroImage: string;
  features: readonly LandingFeatureCopy[];
}

export const landingCopyByLocale: Record<string, LandingCopy> = {
  en: {
    title: "TomoriBot | Open-Source AI Agent & Roleplay Bot for Discord",
    description:
      "TomoriBot is a free, open-source Discord bot with persistent memory, multiple personas, agentic tools, media generation, and support for hosted or local AI models.",
    heading: "AI companions for Discord",
    tagline: [
      "Give your server a cast of characters with TomoriBot. ",
      "Free & Open Source",
      " agentic AI that can remember and be customized to your server's liking!",
    ],
    menu: "Menu",
    featureLink: "Features",
    docs: "Docs",
    community: "Community",
    developmentStatus: "Currently in active development",
    readDocs: "Read the docs",
    invite: "Invite TomoriBot",
    viewGitHub: "View on GitHub",
    language: "Language",
    dark: "Switch to dark mode",
    light: "Switch to light mode",
    home: "TomoriBot home",
    links: "TomoriBot links",
    supportKofi: "Support on Ko-fi",
    supportPatreon: "Support on Patreon",
    showcase: "TomoriBot in action",
    previous: "Previous feature",
    next: "Next feature",
    chooseFeature: "Choose a feature",
    viewFeature: "View",
    galleryInstruction: "Click the left or right half to move through the gallery.",
    zoom: "Enlarge screenshot for",
    close: "Close",
    languagesHeading: (count) => `Available in ${count} languages`,
    documentationLanguages: "Documentation languages",
    heroImage: "Tomori winks and flashes a peace sign, her plug tail curling up behind her.",
    features: [
      {
        title: "Multiple Personas",
        description: "Run several custom characters in one server, each with their own settings, memories, and avatars.",
      },
      { title: "Natural Nudges", description: "Personas start conversations and join in without a mention, making them feel more human." },
      {
        title: "Persistent Memory",
        description: "Keep useful context across conversations, channels, and servers with server and personal memories.",
      },
      {
        title: "Agentic Tools",
        description: "Search the web, schedule reminders, use custom MCP tools, and complete multi-step tasks.",
      },
      {
        title: "Media Generation",
        description: "Understand and generate images, short videos, and voice messages directly inside Discord.",
      },
      {
        title: "Voice Chat",
        description:
          "Use /voice join to bring Tomori into a call with friends or other TomoriBots. She can use tools, start a conversation, jump in, or just listen.",
      },
      {
        title: "Fully Local Setup",
        description: "Self-host with local models, ComfyUI, SearXNG, voice servers, and MCP integrations.",
      },
      {
        title: "SillyTavern Support",
        description: "Import SillyTavern prompt presets, character cards, and lorebooks for use directly in Discord.",
      },
      {
        title: "Server Moderation",
        description: "Control access and costs with quotas, permissions, channel rules, role rules, and audit tools.",
      },
      {
        title: "In-Discord Management",
        description: "Configure personas, providers, prompts, models, tools, memory, and permissions from Discord.",
      },
    ],
  },
  ja: {
    title: "TomoriBot | Discord向けオープンソースAIエージェント＆ロールプレイボット",
    description:
      "TomoriBotは、無料でオープンソースのDiscord向けAIパートナーです。永続メモリで大切なことを覚え、1つのサーバーで複数のペルソナが個性豊かに話します。Web検索やMCPツール、画像・動画・音声の生成に対応し、クラウドのAIモデルでもローカルモデルでも動かせます。",
    heading: "DiscordのAIパートナー",
    tagline: [
      "TomoriBotでサーバーに個性豊かなキャラクターを迎えよう。",
      "無料でオープンソース",
      "のAIエージェントが会話を覚えます。サーバーに合わせて自由にカスタマイズできます！",
    ],
    menu: "メニュー",
    featureLink: "機能",
    docs: "ドキュメント",
    community: "コミュニティ",
    developmentStatus: "現在開発中",
    readDocs: "ドキュメントを読む",
    invite: "TomoriBotを招待",
    viewGitHub: "GitHubで見る",
    language: "言語",
    dark: "ダークモードに切り替える",
    light: "ライトモードに切り替える",
    home: "TomoriBotホーム",
    links: "TomoriBotのリンク",
    supportKofi: "Ko-fiで支援",
    supportPatreon: "Patreonで支援",
    showcase: "TomoriBotでできること",
    previous: "前の機能",
    next: "次の機能",
    chooseFeature: "機能を選択",
    viewFeature: "表示",
    galleryInstruction: "ギャラリー内を移動するには左右半分をクリックしてください。",
    zoom: "スクリーンショットを拡大",
    close: "閉じる",
    languagesHeading: (count) => `${count}言語に対応`,
    documentationLanguages: "ドキュメントの言語",
    heroImage: "ウィンクしてピースサインをするトモリ。後ろにはプラグ付きのしっぽがくるりと巻き上がっている。",
    features: [
      { title: "複数のペルソナ", description: "1つのサーバーで、設定、メモリ、アバターがそれぞれ異なる複数のカスタムキャラクターを使えます。" },
      { title: "自然な呼びかけ", description: "ペルソナがメンションを待たずに会話を始めたり参加したりして、より人間らしく振る舞います。" },
      { title: "永続メモリ", description: "サーバーと個人のメモリにより、会話、チャンネル、サーバーをまたいで役立つコンテキストを維持します。" },
      { title: "エージェントツール", description: "Web検索、リマインダーの予定設定、カスタムMCPツールの利用、複数手順のタスク実行ができます。" },
      { title: "メディア生成", description: "Discord内で画像、短い動画、音声メッセージを理解し、生成します。" },
      {
        title: "ボイスチャット",
        description:
          "/voice join でトモリを通話に呼んで、友達やほかのTomoriBotと一緒に話せます。ツールを使ったり、自分から話題を振ったり、話に加わったり、黙って聞いたりします。",
      },
      { title: "完全ローカル構成", description: "ローカルモデル、ComfyUI、SearXNG、音声サーバー、MCP連携を使ってセルフホストできます。" },
      { title: "SillyTavern対応", description: "SillyTavernのプロンプトプリセットとキャラクターカードをDiscord内で直接利用できます。" },
      { title: "サーバー管理", description: "クォータ、権限、チャンネルルール、ロールルール、監査ツールでアクセスとコストを管理します。" },
      { title: "Discord内での管理", description: "Discordからペルソナ、プロバイダー、プロンプト、モデル、ツール、メモリ、権限を設定できます。" },
    ],
  },
  "zh-TW": {
    title: "TomoriBot | Discord 開源 AI 代理與角色扮演機器人",
    description: "TomoriBot 是免費、開源的 Discord AI 夥伴。持久記憶讓她跨對話記住重要內容，同一伺服器還能擁有多個個性各異的角色。可搜尋網路、使用 MCP 工具、生成圖片、短片與語音，並支援雲端 AI 模型與自行託管的本機模型。",
    heading: "Discord 的 AI 夥伴",
    tagline: [
      "用 TomoriBot 為伺服器打造各具個性的角色。這款",
      "免費開源",
      "的 AI 代理能記住對話，還能依照伺服器的喜好自訂！",
    ],
    menu: "選單",
    featureLink: "功能",
    docs: "文件",
    community: "社群",
    developmentStatus: "目前正在積極開發中",
    readDocs: "閱讀文件",
    invite: "邀請 TomoriBot",
    viewGitHub: "在 GitHub 上查看",
    language: "語言",
    dark: "切換到深色模式",
    light: "切換到淺色模式",
    home: "TomoriBot 首頁",
    links: "TomoriBot 連結",
    supportKofi: "在 Ko-fi 支持我們",
    supportPatreon: "在 Patreon 支持我們",
    showcase: "看看 TomoriBot 能做什麼",
    previous: "上一個功能",
    next: "下一個功能",
    chooseFeature: "選擇功能",
    viewFeature: "查看",
    galleryInstruction: "點擊左右半邊以瀏覽圖庫。",
    zoom: "放大截圖",
    close: "關閉",
    languagesHeading: (count) => `支援 ${count} 種語言`,
    documentationLanguages: "文件語言",
    heroImage: "Tomori 眨眼比出勝利手勢，身後的插頭尾巴向上捲起。",
    features: [
      { title: "多個角色", description: "在同一伺服器中使用多個自訂角色，每個角色都有自己的設定、記憶與頭像。" },
      { title: "自然互動", description: "角色無須被提及就能主動開啟或加入對話，互動更像真人。" },
      { title: "持久記憶", description: "透過伺服器與個人記憶，在對話、頻道與伺服器之間保留有用的內容。" },
      { title: "代理工具", description: "搜尋網路、排定提醒、使用自訂 MCP 工具，並完成多步驟任務。" },
      { title: "媒體生成", description: "直接在 Discord 中理解並生成圖片、短片與語音訊息。" },
      {
        title: "語音聊天",
        description:
          "用 /voice join 邀請 Tomori 加入通話，跟朋友或其他 TomoriBot 一起聊天。她能使用工具、主動開啟話題、插話，也能靜靜聆聽。",
      },
      { title: "完全本機部署", description: "使用本機模型、ComfyUI、SearXNG、語音伺服器與 MCP 整合自行託管。" },
      { title: "支援 SillyTavern", description: "直接在 Discord 中使用 SillyTavern 提示詞預設、角色卡與世界書。" },
      { title: "伺服器管理", description: "透過配額、權限、頻道規則、身分組規則與稽核工具控制存取與成本。" },
      { title: "在 Discord 中管理", description: "可直接從 Discord 設定角色、提供者、提示詞、模型、工具、記憶與權限。" },
    ],
  },
  "zh-CN": {
    title: "TomoriBot | 面向 Discord 的开源 AI 智能体与角色扮演机器人",
    description: "TomoriBot 是免费、开源的 Discord AI 伙伴。持久记忆让她跨对话记住重要内容，同一服务器还能拥有多个个性各异的角色。可搜索网络、使用 MCP 工具、生成图片、短视频和语音，并支持云端 AI 模型与自行托管的本地模型。",
    heading: "Discord 的 AI 伙伴",
    tagline: [
      "用 TomoriBot 为服务器创建个性各异的角色。这款",
      "免费开源",
      "的 AI 智能体能记住对话，还能按服务器的喜好定制！",
    ],
    menu: "菜单",
    featureLink: "功能",
    docs: "文档",
    community: "社区",
    developmentStatus: "目前正在积极开发中",
    readDocs: "阅读文档",
    invite: "邀请 TomoriBot",
    viewGitHub: "在 GitHub 上查看",
    language: "语言",
    dark: "切换到深色模式",
    light: "切换到浅色模式",
    home: "TomoriBot 首页",
    links: "TomoriBot 链接",
    supportKofi: "在 Ko-fi 支持我们",
    supportPatreon: "在 Patreon 支持我们",
    showcase: "看看 TomoriBot 能做什么",
    previous: "上一个功能",
    next: "下一个功能",
    chooseFeature: "选择功能",
    viewFeature: "查看",
    galleryInstruction: "点击左右半边以浏览图库。",
    zoom: "放大截图",
    close: "关闭",
    languagesHeading: (count) => `支持 ${count} 种语言`,
    documentationLanguages: "文档语言",
    heroImage: "Tomori 眨眼比出胜利手势，身后的插头尾巴向上卷起。",
    features: [
      { title: "多个角色", description: "在同一服务器中使用多个自定义角色，每个角色都有自己的设置、记忆和头像。" },
      { title: "自然互动", description: "角色无需被提及就能主动开启或加入对话，互动更像真人。" },
      { title: "持久记忆", description: "通过服务器和个人记忆，在对话、频道和服务器之间保留有用的上下文。" },
      { title: "智能体工具", description: "搜索网络、安排提醒、使用自定义 MCP 工具，并完成多步骤任务。" },
      { title: "媒体生成", description: "直接在 Discord 中理解并生成图片、短视频和语音消息。" },
      {
        title: "语音聊天",
        description:
          "用 /voice join 邀请 Tomori 加入通话，和朋友或其他 TomoriBot 一起聊天。她能使用工具、主动发起话题、插话，也能静静倾听。",
      },
      { title: "完全本地部署", description: "使用本地模型、ComfyUI、SearXNG、语音服务器和 MCP 集成自行托管。" },
      { title: "支持 SillyTavern", description: "直接在 Discord 中使用 SillyTavern 提示词预设、角色卡和世界书。" },
      { title: "服务器管理", description: "通过配额、权限、频道规则、身份组规则和审计工具控制访问与成本。" },
      { title: "在 Discord 中管理", description: "可直接从 Discord 配置角色、提供商、提示词、模型、工具、记忆和权限。" },
    ],
  },
  "es-419": {
    title: "TomoriBot | Agente de IA y bot de rol de código abierto para Discord",
    description: "TomoriBot es un bot de Discord gratuito y de código abierto con memoria persistente, múltiples personajes, herramientas de agente, generación multimedia y compatibilidad con modelos de IA alojados o locales.",
    heading: "Compañeros de IA para Discord",
    tagline: [
      "Dale vida a tu servidor con los personajes de TomoriBot. Un agente de IA ",
      "gratuito y de código abierto",
      " que recuerda tus conversaciones y se adapta a los gustos de tu servidor.",
    ],
    menu: "Menú",
    featureLink: "Funciones",
    docs: "Documentación",
    community: "Comunidad",
    developmentStatus: "Actualmente en desarrollo activo",
    readDocs: "Leer la documentación",
    invite: "Invitar a TomoriBot",
    viewGitHub: "Ver en GitHub",
    language: "Idioma",
    dark: "Cambiar al modo oscuro",
    light: "Cambiar al modo claro",
    home: "Inicio de TomoriBot",
    links: "Enlaces de TomoriBot",
    supportKofi: "Apoyar en Ko-fi",
    supportPatreon: "Apoyar en Patreon",
    showcase: "TomoriBot en acción",
    previous: "Función anterior",
    next: "Función siguiente",
    chooseFeature: "Elegir una función",
    viewFeature: "Ver",
    galleryInstruction: "Haz clic en la mitad izquierda o derecha para recorrer la galería.",
    zoom: "Ampliar captura de",
    close: "Cerrar",
    languagesHeading: (count) => `Disponible en ${count} idiomas`,
    documentationLanguages: "Idiomas de la documentación",
    heroImage: "Tomori guiña un ojo y hace la señal de la paz con su cola de enchufe curvada hacia arriba.",
    features: [
      { title: "Múltiples personajes", description: "Usa varios personajes personalizados en un servidor, cada uno con sus propios ajustes, recuerdos y avatares." },
      { title: "Interacciones naturales", description: "Las personas inician conversaciones y participan sin que las mencionen, como lo haría una persona." },
      { title: "Memoria persistente", description: "Conserva contexto útil entre conversaciones, canales y servidores con memorias personales y del servidor." },
      { title: "Herramientas de agente", description: "Busca en la web, programa recordatorios, usa herramientas MCP personalizadas y completa tareas de varios pasos." },
      { title: "Generación multimedia", description: "Comprende y genera imágenes, videos cortos y mensajes de voz directamente en Discord." },
      {
        title: "Chat de voz",
        description:
          "Usa /voice join para que Tomori se una a una llamada con tus amigos u otras TomoriBots. Puede usar herramientas, iniciar una charla, intervenir o simplemente escuchar.",
      },
      { title: "Configuración totalmente local", description: "Autoaloja con modelos locales, ComfyUI, SearXNG, servidores de voz e integraciones MCP." },
      { title: "Compatibilidad con SillyTavern", description: "Importa preajustes de prompts y tarjetas de personaje de SillyTavern para usarlos directamente en Discord." },
      { title: "Moderación del servidor", description: "Controla el acceso y los costos con cuotas, permisos, reglas de canal, reglas de rol y herramientas de auditoría." },
      { title: "Gestión en Discord", description: "Configura personajes, proveedores, prompts, modelos, herramientas, memoria y permisos desde Discord." },
    ],
  },
  "pt-BR": {
    title: "TomoriBot | Agente de IA e bot de roleplay de código aberto para Discord",
    description: "TomoriBot é um bot gratuito e de código aberto para Discord, com memória persistente, múltiplas personas, ferramentas de agente, geração de mídia e suporte a modelos de IA hospedados ou locais.",
    heading: "Companheiros de IA no Discord",
    tagline: [
      "Crie um elenco de personagens para seu servidor com o TomoriBot. Um agente de IA ",
      "gratuito e de código aberto",
      " que lembra das conversas e pode ser personalizado do jeito que seu servidor quiser!",
    ],
    menu: "Menu",
    featureLink: "Recursos",
    docs: "Documentação",
    community: "Comunidade",
    developmentStatus: "Atualmente em desenvolvimento ativo",
    readDocs: "Ler a documentação",
    invite: "Convidar TomoriBot",
    viewGitHub: "Ver no GitHub",
    language: "Idioma",
    dark: "Ativar modo escuro",
    light: "Ativar modo claro",
    home: "Página inicial do TomoriBot",
    links: "Links do TomoriBot",
    supportKofi: "Apoiar no Ko-fi",
    supportPatreon: "Apoiar no Patreon",
    showcase: "TomoriBot em ação",
    previous: "Recurso anterior",
    next: "Próximo recurso",
    chooseFeature: "Escolher um recurso",
    viewFeature: "Ver",
    galleryInstruction: "Clique na metade esquerda ou direita para percorrer a galeria.",
    zoom: "Ampliar captura de",
    close: "Fechar",
    languagesHeading: (count) => `Disponível em ${count} idiomas`,
    documentationLanguages: "Idiomas da documentação",
    heroImage: "Tomori pisca e faz o sinal da paz, com a cauda de tomada curvada para cima.",
    features: [
      { title: "Múltiplas personas", description: "Use vários personagens personalizados em um servidor, cada um com suas próprias configurações, memórias e avatares." },
      { title: "Interações naturais", description: "As personas iniciam conversas e participam sem serem mencionadas, tornando a interação mais humana." },
      { title: "Memória persistente", description: "Mantenha contexto útil entre conversas, canais e servidores com memórias pessoais e do servidor." },
      { title: "Ferramentas de agente", description: "Pesquise na web, agende lembretes, use ferramentas MCP personalizadas e conclua tarefas em várias etapas." },
      { title: "Geração de mídia", description: "Entenda e gere imagens, vídeos curtos e mensagens de voz diretamente no Discord." },
      {
        title: "Chat de voz",
        description:
          "Use /voice join para chamar a Tomori para uma conversa com amigos ou outras TomoriBots. Ela pode usar ferramentas, puxar assunto, entrar no papo ou só ouvir.",
      },
      { title: "Configuração totalmente local", description: "Hospede por conta própria com modelos locais, ComfyUI, SearXNG, servidores de voz e integrações MCP." },
      { title: "Suporte ao SillyTavern", description: "Importe predefinições de prompt e cartões de personagem do SillyTavern para uso direto no Discord." },
      { title: "Moderação do servidor", description: "Controle acesso e custos com cotas, permissões, regras de canal, regras de cargo e ferramentas de auditoria." },
      { title: "Gerenciamento no Discord", description: "Configure personas, provedores, prompts, modelos, ferramentas, memória e permissões pelo Discord." },
    ],
  },
  vi: {
    title: "TomoriBot | Tác nhân AI mã nguồn mở và bot nhập vai cho Discord",
    description: "TomoriBot là bot Discord miễn phí, mã nguồn mở với bộ nhớ bền vững, nhiều nhân cách, công cụ tác tử, tạo nội dung đa phương tiện và hỗ trợ mô hình AI lưu trữ hoặc cục bộ.",
    heading: "Bạn đồng hành AI trên Discord",
    tagline: [
      "Tạo dàn nhân vật cho máy chủ của bạn với TomoriBot. Tác nhân AI ",
      "miễn phí và mã nguồn mở",
      " này có thể ghi nhớ các cuộc trò chuyện và cho phép bạn tùy chỉnh theo ý thích của cả máy chủ!",
    ],
    menu: "Menu",
    featureLink: "Tính năng",
    docs: "Tài liệu",
    community: "Cộng đồng",
    developmentStatus: "Hiện đang được phát triển tích cực",
    readDocs: "Đọc tài liệu",
    invite: "Mời TomoriBot",
    viewGitHub: "Xem trên GitHub",
    language: "Ngôn ngữ",
    dark: "Chuyển sang chế độ tối",
    light: "Chuyển sang chế độ sáng",
    home: "Trang chủ TomoriBot",
    links: "Liên kết TomoriBot",
    supportKofi: "Ủng hộ trên Ko-fi",
    supportPatreon: "Ủng hộ trên Patreon",
    showcase: "TomoriBot làm được gì?",
    previous: "Tính năng trước",
    next: "Tính năng tiếp theo",
    chooseFeature: "Chọn tính năng",
    viewFeature: "Xem",
    galleryInstruction: "Nhấp vào nửa bên trái hoặc phải để di chuyển trong thư viện.",
    zoom: "Phóng to ảnh chụp màn hình",
    close: "Đóng",
    languagesHeading: (count) => `Hỗ trợ ${count} ngôn ngữ`,
    documentationLanguages: "Ngôn ngữ tài liệu",
    heroImage: "Tomori nháy mắt và giơ tay hình chữ V, chiếc đuôi có phích cắm cong lên phía sau.",
    features: [
      { title: "Nhiều nhân cách", description: "Dùng nhiều nhân vật tùy chỉnh trong một máy chủ, mỗi nhân vật có thiết lập, ký ức và ảnh đại diện riêng." },
      { title: "Tương tác tự nhiên", description: "Các persona tự bắt đầu và tham gia trò chuyện mà không cần được nhắc đến, tạo cảm giác gần gũi hơn." },
      { title: "Bộ nhớ bền vững", description: "Giữ ngữ cảnh hữu ích qua các cuộc trò chuyện, kênh và máy chủ bằng bộ nhớ máy chủ và cá nhân." },
      { title: "Công cụ tác tử", description: "Tìm kiếm web, lên lịch nhắc nhở, dùng công cụ MCP tùy chỉnh và hoàn thành tác vụ nhiều bước." },
      { title: "Tạo nội dung đa phương tiện", description: "Hiểu và tạo hình ảnh, video ngắn và tin nhắn thoại trực tiếp trong Discord." },
      {
        title: "Trò chuyện thoại",
        description:
          "Dùng /voice join để mời Tomori vào cuộc gọi cùng bạn bè hoặc các TomoriBot khác. Cô ấy có thể dùng công cụ, bắt chuyện, góp lời hoặc chỉ lắng nghe.",
      },
      { title: "Thiết lập hoàn toàn cục bộ", description: "Tự lưu trữ với mô hình cục bộ, ComfyUI, SearXNG, máy chủ giọng nói và tích hợp MCP." },
      { title: "Hỗ trợ SillyTavern", description: "Nhập cấu hình lời nhắc và thẻ nhân vật SillyTavern để dùng trực tiếp trong Discord." },
      { title: "Kiểm duyệt máy chủ", description: "Kiểm soát quyền truy cập và chi phí bằng hạn ngạch, quyền hạn, quy tắc kênh, quy tắc vai trò và công cụ kiểm toán." },
      { title: "Quản lý trong Discord", description: "Cấu hình nhân cách, nhà cung cấp, lời nhắc, mô hình, công cụ, bộ nhớ và quyền hạn từ Discord." },
    ],
  },
};
