// 命令与参数说明的中文覆盖表。
//
// **范围有意收窄到界面里能看到的站点(小红书、X、YouTube、B站、微信公众号、微信视频号)。** 目录里的 description 与
// arg.help 来自 opencli 的 manifest,绝大多数是英文;逐条翻译既不可能、也不该由本仓假装完成——
// 机翻的错译会比英文原文更误导人(参数说明直接决定用户填什么值)。因此:**表里有就用中文,表里没有
// 就如实回落英文原文**,不做任何自动翻译、不留半截译文。
//
// 文案原则:一句话说清「读什么、给谁看」,不复述实现细节。
// 例:timeline 的 top-by-engagement 原文列了完整加权公式(likes×1 + retweets×3 + …),
// 那是实现说明不是使用说明——用户要知道的是「按互动量重排、取前 N 条」,公式留给文档。
//
// title 是列表和详情页用的中文短名(4–8 个字),英文命令名作为次要信息另行显示;
// 译文依据是 node_modules/@jackwener/opencli/clis/<站点>/ 下适配器自己的描述和参数。

// choices:下拉选项值 → 中文标签。选项值本身保持英文(opencli 要求 choices 是纯字符串)。
type CommandCopy = {
  title?: string
  description: string
  args?: Record<string, string>
  choices?: Record<string, Record<string, string>>
}

const ZH: Record<string, CommandCopy> = {
  // ——— 小红书 ———
  'xiaohongshu/ask': {
    title: '问小红书点点',
    description: '向小红书「点点」提问，返回回答和引用来源',
    args: {
      query: '向点点提的问题',
      timeout: '最长等待点点回答的秒数（1–180）',
      'source-limit': '最多返回几条引用笔记（1–50）',
    },
  },
  'xiaohongshu/comments': {
    title: '笔记评论',
    description: '读取小红书笔记的评论，可选包含楼中楼回复',
    args: {
      'note-id': '笔记链接或分享文案',
      limit: '一级评论条数（最多 50）',
      'with-replies': '包含楼中楼回复',
    },
  },
  'xiaohongshu/creator-note-detail': {
    title: '单篇笔记数据',
    description: '读取创作者中心里单篇笔记的详细数据：笔记信息、核心与互动数据、观看来源、观众画像和趋势',
    args: {
      'note-id': '笔记 ID（从「创作者笔记数据」或笔记数据页的链接里取）',
    },
  },
  'xiaohongshu/creator-notes': {
    title: '创作者笔记数据',
    description: '读取创作者中心的笔记列表，以及每篇的标题、日期、观看、点赞、收藏、评论数据',
    args: {
      limit: '返回条数',
    },
  },
  'xiaohongshu/creator-notes-summary': {
    title: '近期笔记汇总',
    description: '批量汇总最近几篇笔记的关键数据：笔记列表加每篇的核心数据',
    args: {
      limit: '汇总最近几篇笔记',
      timeout: '整条命令最长运行秒数（默认 180）',
    },
  },
  'xiaohongshu/creator-profile': {
    title: '创作者账号信息',
    description: '读取创作者账号信息：粉丝、关注、获赞、成长等级',
  },
  'xiaohongshu/creator-stats': {
    title: '创作者数据总览',
    description: '读取创作者数据总览：观看、点赞、收藏、评论、分享、涨粉，含每日趋势；可选近 7 天或近 30 天',
    args: {
      period: '统计周期，seven 近 7 天、thirty 近 30 天',
    },
    choices: {
      period: { seven: '近 7 天', thirty: '近 30 天' },
    },
  },
  'xiaohongshu/delete-note': {
    title: '删除笔记',
    description: '删除已发布的笔记（创作者中心操作）；默认只核对目标，打开 execute 选项才会真正删除',
    args: {
      'note-id': '笔记 ID，如 6a08ba0b000000000702a893，可从「创作者笔记数据」或笔记链接里取',
      execute: '真的点删除并确认；不打开时只核对要删的是哪篇',
    },
  },
  'xiaohongshu/download': {
    title: '下载笔记素材',
    description: '下载小红书笔记中的图片和视频',
    args: {
      'note-id': '笔记链接，要带 xsec_token 的完整链接，或 xhslink 短链接',
      output: '保存到哪个文件夹',
    },
  },
  'xiaohongshu/draft-clear': {
    title: '清空本地草稿',
    description: '清空小红书本地草稿；默认只统计数量，打开 execute 选项才会真正清空',
    args: {
      type: '草稿类型，image 图文、video 视频、article 长文、audio 音频、all 全部',
      execute: '真的清空本地草稿；不打开时只统计数量',
    },
  },
  'xiaohongshu/draft-delete': {
    title: '删除本地草稿',
    description: '删除一条小红书本地草稿；默认只核对，打开 execute 选项才会真正删除',
    args: {
      id: '草稿 ID（「本地草稿列表」命令的输出里有）',
      type: '草稿类型，image 图文、video 视频、article 长文、audio 音频',
      execute: '真的删除这条本地草稿；不打开时只核对',
    },
  },
  'xiaohongshu/draft-open': {
    title: '查看草稿详情',
    description: '读取一条小红书本地草稿的详情',
    args: {
      id: '草稿 ID（「本地草稿列表」命令的输出里有）',
      type: '草稿类型，image 图文、video 视频、article 长文、audio 音频',
    },
  },
  'xiaohongshu/drafts': {
    title: '本地草稿列表',
    description: '列出小红书本地草稿箱里的草稿',
    args: {
      type: '草稿类型，image 图文、video 视频、article 长文、audio 音频',
    },
  },
  'xiaohongshu/whoami': {
    title: '当前账号',
    description: '查看当前登录的小红书账号（昵称、粉丝数）',
  },
  'xiaohongshu/feed': {
    title: '首页推荐',
    description: '读取小红书首页推荐流',
    args: { limit: '返回条数' },
  },
  'xiaohongshu/follow': {
    title: '关注用户',
    description: '关注指定的小红书用户（在个人主页上模拟点击关注）',
    args: {
      'user-id': '用户 ID（如 5d8f88dc0000000001005d3a）或主页链接',
    },
  },
  'xiaohongshu/login': {
    title: '登录账号',
    description: '打开小红书登录页，等浏览器完成登录',
    args: {
      timeout: '最长等待登录的秒数',
    },
  },
  'xiaohongshu/switch-account': {
    title: '切换账号',
    description: '在浏览器里打开小红书，退出当前账号并登录另一个，换好后自动结束',
    args: {
      timeout: '最长等待新账号登录的秒数（最多 300）',
    },
  },
  'xiaohongshu/note': {
    title: '笔记详情',
    description: '读取小红书笔记的正文和互动数据',
    args: { 'note-id': '笔记链接或分享文案' },
  },
  'xiaohongshu/notifications': {
    title: '我的通知',
    description: '读取小红书通知，类型可选 mentions（提及）、likes（点赞）、connections（新增关注）',
    args: {
      type: '通知类型，mentions 评论和@、likes 赞和收藏、connections 新增关注',
      limit: '返回条数',
    },
  },
  'xiaohongshu/publish': {
    title: '发布图文笔记',
    description: '发布小红书图文笔记（创作者中心操作），可配文字卡片，也可只存为草稿',
  },
  'xiaohongshu/saved': {
    title: '收藏的笔记',
    description: '读取小红书收藏笔记；可按收藏夹筛选，也可只列出收藏夹',
    args: {
      id: '用户 ID 或主页链接，留空使用当前登录账号',
      collection: '收藏夹名称，留空读取全部收藏',
      'list-collections': '只列出收藏夹，不读取笔记',
      limit: '返回条数',
    },
  },
  // 旧版收藏专辑命令,目录里已隐藏,保留旧记录的中文说明。
  'xiaohongshu/collections': {
    description: '读取小红书收藏专辑列表及每个专辑的笔记数量',
    args: {
      id: '用户 ID 或主页链接，留空使用当前登录账号',
      limit: '返回专辑数量',
    },
  },
  'xiaohongshu/liked': {
    title: '点赞过的笔记',
    description: '读取小红书点赞过的笔记列表',
    args: {
      limit: '返回条数',
      id: '用户 ID 或主页链接，留空使用当前登录账号',
    },
  },
  'xiaohongshu/search': {
    title: '搜索笔记',
    description: '搜索小红书笔记，可用小红书自带的排序、发布时间和笔记类型筛选',
    args: {
      query: '搜索关键词',
      limit: '返回条数',
      sort: '排序依据，默认综合',
      time: '发布时间，默认不限',
      type: '笔记类型，默认不限',
    },
    choices: {
      sort: { general: '综合', latest: '最新', likes: '最多点赞', comments: '最多评论', collects: '最多收藏' },
      time: { all: '不限', day: '一天内', week: '一周内', 'half-year': '半年内' },
      type: { all: '不限', video: '视频', image: '图文' },
    },
  },
  'xiaohongshu/unfollow': {
    title: '取消关注',
    description: '取消关注指定的小红书用户（在个人主页上模拟点击）',
    args: {
      'user-id': '用户 ID（如 5d8f88dc0000000001005d3a）或主页链接',
    },
  },
  'xiaohongshu/user': {
    title: '博主主页笔记',
    description: '读取小红书博主主页上的公开笔记',
    args: {
      id: '用户 ID 或主页链接',
      limit: '返回笔记数（1–1000）',
      timeout: '最长加载秒数（1–1800）',
    },
  },
  'xiaohongshu/user-posts': {
    title: '博主全部笔记',
    description: '提取小红书博主的全部笔记链接，可按标题关键词、发布时间筛选，按点赞数排序',
    args: {
      id: '博主 ID 或主页链接',
      keyword: '标题关键词，空格分隔',
      range: '发布时间范围，默认全部',
      sort: '排序，默认按发布时间',
      timeout: '最长加载秒数（30–600）',
    },
    choices: {
      range: { all: '全部', today: '今天', '3d': '近 3 天', '7d': '近 7 天', '15d': '近半个月', '1m': '近 1 个月', '3m': '近 3 个月', '6m': '近半年' },
      sort: { time: '按发布时间', likes: '按点赞数' },
    },
  },
  'xiaohongshu/comment': {
    title: '发表评论',
    description: '在小红书笔记下发表评论；打开 execute 选项才会真的发出',
    args: {
      note: '笔记链接或 24 位笔记 ID，最好用带 xsec_token 的完整链接',
      text: '要发表的评论内容',
      execute: '真的发出评论；不打开时命令不会写入',
    },
  },
  'xiaohongshu/comment-delete': {
    title: '删除评论',
    description: '删除自己在小红书笔记下发的评论；打开 execute 选项才会真的删除',
    args: {
      note: '笔记链接或 24 位笔记 ID，最好用带 xsec_token 的完整链接',
      'comment-id': '要删除的评论 ID（「发表评论」命令的输出里有）',
      execute: '真的删除评论；不打开时命令不会写入',
    },
  },

  // ——— B站 ———
  'bilibili/comment': {
    title: '发表评论',
    description: '在 B站视频下发表评论或回复，@用户会解析为真实提及；打开 execute 选项才会真正发出',
    args: {
      bvid: '视频 BV 号、视频链接或 b23.tv 短链接',
      message: '评论内容；其中的 @用户名 会变成真正的 @提及',
      parent: '要回复的那条一级评论的 rpid（发一级评论时不填）',
      execute: '真的发出评论；不打开时命令不会写入',
    },
  },
  'bilibili/comments': {
    title: '视频评论',
    description: '获取 B站视频的评论，也可读取某条评论下的楼中楼回复',
    args: {
      bvid: '视频 BV 号（如 BV1WtAGzYEBm）',
      parent: '要读回复的那条评论的 rpid，填了就读它下面的回复，而不是一级评论',
      limit: '返回条数（最多 50）',
    },
  },
  'bilibili/creator-stats': {
    title: '稿件创作数据',
    description: '读取当前账号某个稿件在创作中心的核心指标：播放、点赞、评论、弹幕、收藏、投币、分享、涨粉，以及完播率、互动率等',
    args: {
      bvid: '视频 BV 号或 bilibili.com 视频链接，BV 号区分大小写',
    },
  },
  'bilibili/download': {
    title: '下载视频',
    description: '下载 B站视频，需要先安装 yt-dlp',
    args: {
      bvid: '视频 BV 号（如 BV1xxx）',
      output: '保存到哪个文件夹，相对路径从「下载」文件夹算起',
      quality: '画质，best 最高、1080p、720p、480p',
    },
  },
  'bilibili/dynamic': {
    title: '动态列表',
    description: '读取 B站的动态流',
  },
  'bilibili/favorite': {
    title: '我的收藏夹',
    description: '读取我的收藏夹里的视频，默认第一个收藏夹，可指定收藏夹 ID',
    args: {
      fid: '收藏夹 ID，留空使用第一个收藏夹',
      limit: '返回条数',
      page: '页码',
    },
  },
  'bilibili/feed': {
    title: '动态时间线',
    description: '读取动态时间线：不指定用户时是你关注的时间线，指定用户则是其动态，可按类型筛选',
    args: {
      limit: '返回条数',
      type: '动态类型，all 全部、video 视频、article 专栏、draw 图片、text 文字',
      pages: '读几页（每页约 20 条）',
    },
  },
  'bilibili/feed-detail': {
    title: '动态详情',
    description: '查看某条动态的详情，支持充电专属内容',
  },
  'bilibili/follow': {
    title: '关注用户',
    description: '关注 B站用户，需要登录',
  },
  'bilibili/following': {
    title: '关注列表',
    description: '读取 B站用户的关注列表，默认是当前登录用户',
  },
  'bilibili/history': {
    title: '观看历史',
    description: '读取我的 B站观看历史',
    args: {
      limit: '返回条数',
    },
  },
  'bilibili/login': {
    title: '登录账号',
    description: '打开 B站登录页，等浏览器完成登录',
    args: {
      timeout: '最长等待登录的秒数',
    },
  },
  'bilibili/switch-account': {
    title: '切换账号',
    description: '在浏览器里打开 B站，退出当前账号并登录另一个，换好后自动结束',
    args: {
      timeout: '最长等待新账号登录的秒数（最多 300）',
    },
  },
  'bilibili/me': {
    title: '我的资料',
    description: '读取我的 B站资料：昵称、UID、等级、硬币、粉丝和关注数',
  },
  'bilibili/ranking': {
    title: '视频排行榜',
    description: '读取 B站视频排行榜',
  },
  'bilibili/search': {
    title: '搜索视频或用户',
    description: '搜索 B站视频或用户',
    args: {
      query: '搜索关键词',
      type: '搜索类型，video 视频、user 用户',
      page: '结果页码',
      limit: '返回条数',
    },
  },
  'bilibili/subtitle': {
    title: '视频字幕',
    description: '获取 B站视频的字幕，可指定语言和分P',
  },
  'bilibili/summary': {
    title: 'AI 视频总结',
    description: '获取 B站视频的官方 AI 总结（和视频页「AI总结」一致，含分段大纲和时间戳）',
    args: {
      bvid: '视频 BV 号、视频链接或 b23.tv 短链接',
    },
  },
  'bilibili/unfollow': {
    title: '取消关注',
    description: '取消关注 B站用户，需要登录',
  },
  'bilibili/user-videos': {
    title: '用户投稿视频',
    description: '查看指定用户的投稿视频',
    args: {
      uid: '用户 UID 或用户名',
      limit: '返回条数',
      order: '排序，pubdate 最新发布、click 最多播放、stow 最多收藏',
      page: '页码',
    },
  },
  'bilibili/video': {
    title: '视频信息',
    description: '获取 B站视频的元数据（标题、作者、时长、数据等）',
    args: {
      bvid: 'BV 号、视频链接或 b23.tv 短链接',
    },
  },
  'bilibili/whoami': {
    title: '当前账号',
    description: '查看当前登录的 B 站账号（UID、昵称、等级）',
  },
  'bilibili/hot': {
    title: '热门视频',
    description: '读取 B 站热门视频榜',
    args: { limit: '返回条数' },
  },

  // ——— X ———
  'twitter/accept': {
    title: '自动通过私信请求',
    description: '按关键词自动通过符合条件的私信请求，可限制最多通过的数量',
    args: {
      query: '要匹配的关键词，多个用逗号分隔、命中任一个即可（如「群,微信」）',
      max: '最多通过几条请求',
      timeout: '整条命令最长运行秒数，批量操作默认 600',
    },
  },
  'twitter/article': {
    title: '读取长文章',
    description: '读取推文里的长文章（Article），导出为 Markdown',
    args: {
      'tweet-id': '包含长文的推文 ID 或链接',
    },
  },
  'twitter/block': {
    title: '屏蔽用户',
    description: '屏蔽指定的 X 用户',
    args: {
      username: '要屏蔽的用户名（不带 @）',
    },
  },
  'twitter/bookmark': {
    title: '收藏推文',
    description: '把指定推文加入书签',
    args: {
      url: '要加书签的推文链接',
    },
  },
  'twitter/bookmark-folder': {
    title: '文件夹内的书签',
    description: '读取某个书签文件夹里的推文；文件夹 ID 可用「书签文件夹列表」命令获取',
    args: {
      'folder-id': '书签文件夹 ID（「书签文件夹列表」命令的输出里有）',
      limit: '返回条数',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排（按收藏时间）',
    },
  },
  'twitter/bookmark-folders': {
    title: '书签文件夹列表',
    description: '列出你的书签文件夹，含文件夹 ID、名称、条数和创建时间',
  },
  'twitter/bookmarks': {
    title: '我的书签',
    description: '读取你的书签（收藏的推文，最新的在前）',
    args: {
      limit: '返回条数；打开 all 时不起作用',
      all: '一直翻页读完全部书签；书签很多时最好同时填 output-file',
      'resume-file': '断点续读文件，读全部书签中途断了，下次从这里接着读',
      'output-file': '把全部结果写成 JSONL 文件；要同时打开 all 并填 resume-file',
      'max-pages': '最多翻几页，防止一直翻下去（默认 100，打开 all 时自动放宽）',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排（按收藏时间）；不能和 output-file 一起用',
    },
  },
  'twitter/collection': {
    title: '按时间读推文',
    description: '读取某个用户的推文，一直翻到指定时间为止，每条带转发、引用的关系信息，并附完成回执',
    args: {
      username: '用户名（带不带 @ 都行）',
      until: '往前读到的时间点，RFC3339 格式（如 2026-01-01T00:00:00Z），读完了也会停',
      limit: '安全上限，读到这么多条还没到 until 就报错停止',
      'page-delay': '每翻一页之间等待的秒数',
    },
  },
  'twitter/delete': {
    title: '删除推文',
    description: '按链接删除指定的推文',
    args: {
      url: '要删除的推文链接',
    },
  },
  'twitter/device-follow': {
    title: '铃铛通知动态',
    description: '读取已开启铃铛通知的账号的新推文（通知里“某某等 N 人有新帖子”聚合的那一批）',
    args: {
      limit: '返回条数（1–200）',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排',
    },
  },
  'twitter/download': {
    title: '下载推文媒体',
    description: '下载 X 上的图片和视频：填用户名则抓取其主页的全部媒体，填推文链接则只下载这一条',
    args: {
      username: '扫描这个用户主页里的媒体（带不带 @ 都行）；和 tweet-url 二选一',
      'tweet-url': '只下载这一条推文里的媒体；和用户名二选一',
      limit: '扫描主页时最多下载几个媒体；填了 tweet-url 时不起作用',
      output: '保存到哪个文件夹，相对路径从「下载」文件夹算起，会再按来源建子文件夹',
    },
  },
  'twitter/follow': {
    title: '关注用户',
    description: '关注指定的 X 用户',
    args: {
      username: '要关注的用户名（不带 @）',
    },
  },
  'twitter/follow-batch': {
    title: '批量关注用户',
    description: '按逗号分隔的用户名列表，批量关注多个 X 用户',
    args: {
      usernames: '要关注的用户名，逗号分隔，带不带 @ 都行',
      'delay-ms': '每次关注之间等待的毫秒数',
    },
  },
  'twitter/followers': {
    title: '粉丝列表',
    description: '读取某个用户的粉丝，不填则读取你自己的',
    args: {
      user: '用户名（带不带 @ 都行），留空查当前登录账号的粉丝',
      limit: '返回条数（正整数）',
    },
  },
  'twitter/following': {
    title: '关注列表',
    description: '读取某个用户关注的账号，不填则读取你自己的',
    args: {
      user: '用户名（带不带 @ 都行），留空查当前登录账号关注的人',
      limit: '返回条数（正整数）',
    },
  },
  'twitter/hide-reply': {
    title: '隐藏回复',
    description: '隐藏你推文下的某条回复，用来处理机器人或垃圾回复',
    args: {
      url: '要隐藏的回复推文链接',
    },
  },
  'twitter/like': {
    title: '点赞推文',
    description: '给指定推文点赞',
    args: {
      url: '要点赞的推文链接',
    },
  },
  'twitter/likes': {
    title: '点赞过的推文',
    description: '读取某个用户点赞过的推文，不填则读取你自己的',
    args: {
      username: '用户名（带不带 @ 都行），留空使用当前登录账号',
      limit: '返回条数；打开 all 时不起作用',
      all: '一直翻页读完全部点赞；点赞很多时最好同时填 output-file',
      'resume-file': '断点续读文件，读全部点赞中途断了，下次从这里接着读',
      'output-file': '把全部结果写成 JSONL 文件；要同时打开 all 并填 resume-file',
      'max-pages': '最多翻几页，防止一直翻下去（默认 100，打开 all 时自动放宽）',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排（按点赞时间）；不能和 output-file 一起用',
    },
  },
  'twitter/list-add': {
    title: '加入列表',
    description: '把用户加入你创建的列表；已在列表中则不做处理',
    args: {
      listId: '你自己的列表 ID，数字，「我的列表」命令的输出里有',
      username: '要加进列表的用户名（带不带 @ 都行）',
    },
  },
  'twitter/list-add-batch': {
    title: '批量加入列表',
    description: '把逗号分隔的多个用户批量加入你创建的列表',
    args: {
      listId: '你自己的列表 ID，数字，「我的列表」命令的输出里有',
      usernames: '要加进列表的用户名，逗号分隔，带不带 @ 都行',
      interval: '每加一个账号之间等待的秒数',
      timeout: '整条批量命令最长运行秒数（默认 600）',
    },
  },
  'twitter/list-create': {
    title: '创建列表',
    description: '新建一个 X 列表，返回新列表的 ID',
    args: {
      name: '列表名称（最多 25 个字）',
      description: '列表简介，可不填（最多 100 个字）',
      mode: '可见范围，public 公开、private 私密',
    },
  },
  'twitter/list-delete': {
    title: '删除列表',
    description: '删除你创建的列表；需要明确确认后才会执行',
    args: {
      listId: '你自己的列表 ID，数字，「我的列表」命令的输出里有',
      confirm: '确认删除列表，必须打开才会真的删除',
      timeout: '整条命令最长运行秒数（默认 300）',
    },
  },
  'twitter/list-remove': {
    title: '移出列表',
    description: '把用户从你创建的列表中移除；本来就不在列表中则不做处理',
    args: {
      listId: '你自己的列表 ID，数字，「我的列表」命令的输出里有',
      username: '要移出列表的用户名（带不带 @ 都行）',
    },
  },
  'twitter/list-remove-batch': {
    title: '批量移出列表',
    description: '把逗号分隔的多个用户批量从你创建的列表中移除',
    args: {
      listId: '你自己的列表 ID，数字，「我的列表」命令的输出里有',
      usernames: '要移出列表的用户名，逗号分隔，带不带 @ 都行',
      interval: '每移出一个账号之间等待的秒数',
      timeout: '整条批量命令最长运行秒数（默认 600）',
    },
  },
  'twitter/list-tweets': {
    title: '列表内的推文',
    description: '读取某个列表时间线里的推文',
    args: {
      listId: '列表 ID，数字，「我的列表」命令的输出里有',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排（按时间）',
    },
  },
  'twitter/lists': {
    title: '我的列表',
    description: '读取你的列表，包括你创建的和你关注的',
    args: {
      limit: '返回条数',
    },
  },
  'twitter/login': {
    title: '登录账号',
    description: '打开 X 登录页，等浏览器完成登录',
    args: {
      timeout: '最长等待登录的秒数',
    },
  },
  'twitter/switch-account': {
    title: '切换账号',
    description: '在浏览器里打开 X，退出当前账号并登录另一个，换好后自动结束',
    args: {
      timeout: '最长等待新账号登录的秒数（最多 300）',
    },
  },
  'twitter/mute-word': {
    title: '添加屏蔽词',
    description: '给你的 X 账号添加一个屏蔽词或短语',
    args: {
      keyword: '要隐藏的词或短语',
    },
  },
  'twitter/notifications': {
    title: '我的通知',
    description: '读取你的通知（点赞、回复、新增关注等），最新的在前',
    args: {
      limit: '返回条数',
    },
  },
  'twitter/post': {
    title: '发布推文',
    description: '发布一条推文或推文串，可附图片',
    args: {
      text: '推文内容',
      images: '图片路径，逗号分隔，最多 4 张（jpg/png/gif/webp）',
    },
  },
  'twitter/profile': {
    title: '用户资料',
    description: '读取某个用户的资料（简介、数据等），不填则读取你自己的',
    args: {
      username: '用户名（带不带 @ 都行），留空使用当前登录账号',
    },
  },
  'twitter/quote': {
    title: '引用推文',
    description: '引用指定推文并附上你的文字，可附本地或网络图片',
    args: {
      url: '要引用的推文链接',
      text: '引用时你要说的话',
      image: '要附上的本地图片路径，可不填',
      'image-url': '要附上的网络图片链接（先下载再附上），可不填',
    },
  },
  'twitter/reply': {
    title: '回复推文',
    description: '回复指定推文，可附本地或网络图片',
    args: {
      url: '要回复的推文链接',
      text: '回复内容',
      image: '要附上的本地图片路径，可不填',
      'image-url': '要附上的网络图片链接（先下载再附上），可不填',
    },
  },
  'twitter/reply-dm': {
    title: '批量回复私信',
    description: '向最近的私信对话发送同一条消息；默认跳过已发送过相同内容的对话',
    args: {
      text: '要发出的消息（如「我的微信 wxkabi」）',
      max: '最多回复几个会话',
      'skip-replied': '已经发过同样内容的会话就跳过',
      timeout: '整条命令最长运行秒数，批量操作默认 600',
    },
  },
  'twitter/retweet': {
    title: '转发推文',
    description: '转发指定推文',
    args: {
      url: '要转推的推文链接',
    },
  },
  'twitter/search': {
    title: '搜索推文',
    description: '搜索 X 上的推文，可按作者、媒体类型筛选或排除某类内容，并可切换热门、最新、图片、视频标签',
    args: {
      query: '搜索内容；X 的搜索语法（如 "完整短语"、#话题、OR、lang:en、since:YYYY-MM-DD、from:）原样生效',
      filter: '旧版搜索分页，作用同 product，只为兼容保留；两个都填时以 product 为准',
      product: '搜索结果分页，top 热门（默认）、live 最新、photos 图片、videos 视频',
      from: '只看这个用户发的推文（开头的 @ 会去掉），等同在搜索内容后加 from:用户名',
      has: '只看带这类内容的推文，media 媒体、images 图片、videos 视频、links 链接、replies 回复',
      exclude: '排除这类推文，replies 回复、retweets 转推、media 媒体、links 链接',
      limit: '返回条数（按 X 筛选后的结果算）',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排（按 X 原本的顺序）',
    },
    choices: {
      filter: { top: '热门', live: '最新' },
      product: { top: '热门', live: '最新', photos: '图片', videos: '视频' },
      has: { media: '媒体', images: '图片', videos: '视频', links: '链接', replies: '回复' },
      exclude: { replies: '回复', retweets: '转推', media: '媒体', links: '链接' },
    },
  },
  'twitter/thread': {
    title: '推文串与回复',
    description: '读取一条推文的完整对话：原推文和全部回复',
    args: {
      'tweet-id': '推文 ID 或完整链接，ID 是一串数字（如 1234567890）',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排（按对话顺序）',
    },
  },
  'twitter/trending': {
    title: '热门话题',
    description: '读取 X 的热门话题',
    args: {
      limit: '显示几条趋势',
    },
  },
  'twitter/tweets': {
    title: '用户最新推文',
    description: '读取某个用户最近发布的推文（按时间倒序，不含置顶），不填则读取你自己的',
    args: {
      username: '用户名（带不带 @ 都行），留空使用当前登录账号',
      limit: '返回条数（1–10000），会自动翻页',
      'page-delay': '每翻一页之间等待的秒数，降低被限流的风险；0 为不等待',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排（按时间）',
    },
  },
  'twitter/unblock': {
    title: '取消屏蔽',
    description: '取消屏蔽指定的 X 用户',
    args: {
      username: '要解除屏蔽的用户名（不带 @）',
    },
  },
  'twitter/unbookmark': {
    title: '取消收藏推文',
    description: '把指定推文从书签中移除',
    args: {
      url: '要取消书签的推文链接',
    },
  },
  'twitter/unfollow': {
    title: '取消关注',
    description: '取消关注指定的 X 用户',
    args: {
      username: '要取消关注的用户名（不带 @）',
    },
  },
  'twitter/unlike': {
    title: '取消点赞',
    description: '取消对指定推文的点赞',
    args: {
      url: '要取消点赞的推文链接',
    },
  },
  'twitter/unretweet': {
    title: '取消转发',
    description: '撤销对指定推文的转发',
    args: {
      url: '要取消转推的推文链接',
    },
  },
  'twitter/whoami': {
    title: '当前账号',
    description: '查看当前登录的 X 账号',
  },
  'twitter/timeline': {
    title: '首页时间线',
    description: '读取你的 X 首页时间线',
    args: {
      type: '时间线类型',
      limit: '返回条数，默认 20',
      'top-by-engagement': '按互动量取前 N 条，0 为不重排',
    },
    choices: {
      type: { 'for-you': '推荐', following: '关注（按时间倒序）' },
    },
  },
  'twitter/list-members': {
    title: '列表成员',
    description: '列出 X 列表里的成员账号',
    args: {
      listId: '列表 ID，数字，「我的列表」命令的输出里有',
      limit: '返回条数（正整数）',
    },
  },

  // ——— YouTube ———
  'youtube/channel': {
    title: '频道信息',
    description: '获取 YouTube 频道信息和近期视频',
    args: {
      id: '频道 ID（UCxxxx）或频道账号（@name 或 name）',
      limit: '最近视频条数（最多 30）',
    },
  },
  'youtube/comments': {
    title: '视频评论',
    description: '获取 YouTube 视频的评论',
    args: {
      url: 'YouTube 视频链接或视频 ID',
      limit: '返回条数（最多 100）',
    },
  },
  'youtube/feed': {
    title: '首页推荐',
    description: '获取 YouTube 首页推荐的视频',
    args: {
      limit: '返回条数（最多 100）',
    },
  },
  'youtube/history': {
    title: '观看历史',
    description: '获取你的 YouTube 观看历史',
    args: {
      limit: '返回条数（最多 200）',
    },
  },
  'youtube/like': {
    title: '点赞视频',
    description: '给指定的 YouTube 视频点赞',
    args: {
      url: 'YouTube 视频链接或视频 ID',
    },
  },
  'youtube/login': {
    title: '登录账号',
    description: '打开 YouTube 登录页，等浏览器完成登录',
    args: {
      timeout: '最长等待登录的秒数',
    },
  },
  'youtube/switch-account': {
    title: '切换账号',
    description: '在浏览器里打开 YouTube，退出当前账号并登录另一个，换好后自动结束',
    args: {
      timeout: '最长等待新账号登录的秒数（最多 300）',
    },
  },
  'youtube/playlist': {
    title: '播放列表内容',
    description: '获取播放列表的信息和其中的视频',
    args: {
      id: '播放列表链接或 ID（PLxxxxxx）',
      limit: '返回条数（最多 200）',
    },
  },
  'youtube/search': {
    title: '搜索视频',
    description: '搜索 YouTube 视频，可按类型、上传时间和排序方式筛选',
    args: {
      query: '搜索内容',
      limit: '返回条数（最多 50）',
      type: '结果类型，shorts 短视频、video 视频、channel 频道、playlist 播放列表',
      upload: '上传时间，hour 一小时内、today 今天、week 本周、month 本月、year 今年',
      sort: '排序，relevance 相关度、date 上传日期、views 观看次数、rating 评分',
    },
  },
  'youtube/subscribe': {
    title: '订阅频道',
    description: '订阅指定的 YouTube 频道',
    args: {
      channel: '频道 ID（UCxxxx）或频道账号（@name）',
    },
  },
  'youtube/transcript': {
    title: '视频字幕文稿',
    description: '获取视频的字幕（文稿），可指定语言；可按段落整理，也可逐条输出原始分段',
    args: {
      url: 'YouTube 视频链接或视频 ID',
      lang: '字幕语言代码（如 en、zh-Hans），留空自动选',
      mode: '输出方式，grouped 合并成段落、raw 逐句原样',
    },
  },
  'youtube/unlike': {
    title: '取消点赞',
    description: '取消对指定视频的点赞',
    args: {
      url: 'YouTube 视频链接或视频 ID',
    },
  },
  'youtube/unsubscribe': {
    title: '取消订阅',
    description: '取消订阅指定的 YouTube 频道',
    args: {
      channel: '频道 ID（UCxxxx）或频道账号（@name）',
    },
  },
  'youtube/video': {
    title: '视频信息',
    description: '获取视频的元数据（标题、播放量、简介等）',
    args: {
      url: 'YouTube 视频链接或视频 ID',
    },
  },
  'youtube/watch-later': {
    title: '稍后观看',
    description: '获取你的「稍后观看」列表',
    args: {
      limit: '返回条数（最多 200）',
    },
  },
  'youtube/whoami': {
    title: '当前账号',
    description: '查看当前登录的 YouTube 账号',
  },
  'youtube/subscriptions': {
    title: '我的订阅',
    description: '列出你订阅的 YouTube 频道',
    args: { limit: '返回条数，默认 50' },
  },
  'youtube/comment': {
    title: '发表评论',
    description: '在 YouTube 视频下发表一级评论；打开 execute 选项才会真的发出',
    args: {
      url: 'YouTube 视频链接或视频 ID',
      text: '要发表的评论内容',
      execute: '真的发出评论；不打开时命令不会写入',
    },
  },

  // ——— 微信视频号 ———
  'wechat-channels/login': {
    title: '登录账号',
    description: '打开视频号登录页，等浏览器完成登录',
    args: {
      timeout: '最长等待登录的秒数',
    },
  },
  'wechat-channels/publish': {
    title: '发布视频',
    description: '把视频发布到微信视频号',
  },
  'wechat-channels/whoami': {
    title: '当前账号',
    description: '查看当前登录的视频号账号',
  },

  // ——— 微信公众号 ———
  'weixin/create-draft': {
    title: '创建图文草稿',
    description: '创建微信公众号图文草稿',
    args: {
      timeout: '整条命令最长运行秒数（默认 180）',
    },
  },
  'weixin/download': {
    title: '下载公众号文章',
    description: '把微信公众号文章下载为 Markdown',
    args: {
      url: '公众号文章链接（mp.weixin.qq.com/s/…）',
      output: '保存到哪个文件夹',
      'download-images': '把文章里的图片也下载到本地',
      'verification-timeout': '遇到微信验证码时最多等它自动通过的秒数；0 为不等待',
    },
  },
  'weixin/drafts': {
    title: '公众号草稿箱',
    description: '列出微信公众号草稿箱里的草稿',
    args: {
      timeout: '整条命令最长运行秒数（默认 60）',
    },
  },
  'weixin/search': {
    title: '搜索公众号文章',
    description: '用搜狗微信搜索公众号文章；要导出正文，把文章链接交给「下载公众号文章」',
  },
}

// 站点显示名。**同样只覆盖试点四站**,其余站点直接用 manifest 里的 site key。
// 目录里有 175 个站点,给每个起中文名既没依据(manifest 不带中文名)也没必要——
// site key 本身("bilibili"、"github")在绝大多数情况下就是最好认的写法。
const SITE_ZH: Record<string, string> = {
  'wechat-channels': '微信视频号',
  weixin: '微信公众号',
  xiaohongshu: '小红书',
  bilibili: 'B站',
  twitter: 'X',
  youtube: 'YouTube',
}

/** 站点显示名:试点四站用中文,其余原样返回 site key。 */
export function siteLabel(site: string): string {
  return SITE_ZH[site] ?? site
}

/** 命令说明:有中文用中文,没有回落 manifest 原文。 */
export function commandDescription(commandKey: string, fallback?: string): string {
  return ZH[commandKey]?.description ?? fallback ?? ''
}

/** 命令的中文短名。表里没有返回 undefined,由调用方决定怎么回落(通常是英文命令名)。 */
export function commandTitle(commandKey: string): string | undefined {
  return ZH[commandKey]?.title
}

/** 参数说明:同上。**逐参数回落**——一条命令译了 description 不代表每个参数都译了。 */
export function argHelp(commandKey: string, argName: string, fallback?: string): string {
  return ZH[commandKey]?.args?.[argName] ?? fallback ?? ''
}

/** 下拉选项的中文标签:表里没有就显示选项值原文。 */
export function choiceLabel(commandKey: string, argName: string, value: string): string {
  return ZH[commandKey]?.choices?.[argName]?.[value] ?? value
}

/** 该命令是否有中文说明。仅供测试与文案盘点使用,不参与渲染判断。 */
export function hasZhCopy(commandKey: string): boolean {
  return commandKey in ZH
}
