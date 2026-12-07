import type { DocCallout } from "@rakazo/chat-ui/web";

export type DocsLanguage = "zh" | "en";
type Text = Record<DocsLanguage, string>;

/** The docs' own source, where every page here can also be read and its history seen. */
export const DOCS_REPOSITORY = "https://github.com/SuncNoob/wuying-rakazo";

/** Where a Chinese page lives beside its English one, in the repository and in the address. */
export const CHINESE_FOLDER = "zh-CN";

/** The page `/docs` opens on. */
export const DOCS_HOME = "rakazo-com-cn";

type DocsSection = {
  title: Text;
  /** `slug` is the English page `docs/<slug>.md`; its Chinese page is `docs/zh-CN/<slug>.md`. */
  pages: readonly { slug: string; label: Text }[];
};

export const DOCS_NAV: readonly DocsSection[] = [
  {
    title: { zh: "开始", en: "Get started" },
    pages: [
      { slug: "rakazo-com-cn", label: { zh: "快速上手", en: "Quick start" } },
      {
        slug: "model-tokens",
        label: { zh: "用 Token 连接模型", en: "Connect a model with a token" },
      },
      { slug: "getting-started", label: { zh: "认识 Rakazo", en: "Getting started" } },
      { slug: "bots-and-chats", label: { zh: "Bot 与对话", en: "Bots and chats" } },
      { slug: "troubleshooting", label: { zh: "故障排除", en: "Troubleshooting" } },
      { slug: "import-an-agent", label: { zh: "导入智能体", en: "Import an agent" } },
    ],
  },
  {
    title: { zh: "使用 Rakazo", en: "Using Rakazo" },
    pages: [
      { slug: "integrations", label: { zh: "连接应用", en: "Connect apps" } },
      { slug: "routines", label: { zh: "例行任务", en: "Routines" } },
      { slug: "pages", label: { zh: "页面", en: "Pages" } },
      { slug: "computer", label: { zh: "Bot 的电脑", en: "The bot's computer" } },
      { slug: "wuying-computers", label: { zh: "无影云电脑", en: "Wuying cloud computers" } },
      { slug: "memory", label: { zh: "记忆", en: "Memory" } },
      { slug: "skills", label: { zh: "技能", en: "Skills" } },
      { slug: "approvals", label: { zh: "审批", en: "Approvals" } },
      { slug: "groups", label: { zh: "群组与团队协作", en: "Groups and teamwork" } },
      { slug: "voice-and-calls", label: { zh: "语音与通话", en: "Voice and calls" } },
      { slug: "meetings", label: { zh: "会议", en: "Meetings" } },
      { slug: "messaging-apps", label: { zh: "聊天应用", en: "Chat apps" } },
    ],
  },
  {
    title: { zh: "设置", en: "Settings" },
    pages: [
      { slug: "models", label: { zh: "模型", en: "Models" } },
      { slug: "model-subscriptions", label: { zh: "模型订阅", en: "Model subscriptions" } },
      { slug: "spaces", label: { zh: "空间", en: "Spaces" } },
      { slug: "bot-secrets", label: { zh: "可重复使用的凭据", en: "Reusable credentials" } },
      { slug: "account", label: { zh: "账户与账单", en: "Account and billing" } },
    ],
  },
  {
    title: { zh: "应用", en: "Apps" },
    pages: [
      { slug: "desktop-app", label: { zh: "桌面应用", en: "Desktop app" } },
      { slug: "mobile-app", label: { zh: "移动应用", en: "Mobile app" } },
    ],
  },
  {
    title: { zh: "进阶", en: "Advanced" },
    pages: [
      { slug: "fleet-management", label: { zh: "管理 Bot 的 Bot", en: "Bots that manage bots" } },
      { slug: "build-a-plugin", label: { zh: "构建插件", en: "Build a plugin" } },
      { slug: "board", label: { zh: "工单看板", en: "Ticket board" } },
      { slug: "bot-api", label: { zh: "API、MCP 和 CLI", en: "API, MCP and CLI" } },
    ],
  },
  {
    title: { zh: "自托管", en: "Self-hosting" },
    pages: [
      { slug: "self-host", label: { zh: "概览", en: "Overview" } },
      { slug: "self-host-configuration", label: { zh: "配置", en: "Configuration" } },
      { slug: "self-host-secrets", label: { zh: "密钥", en: "Secrets" } },
      { slug: "self-host-production", label: { zh: "生产部署", en: "Production deployment" } },
      { slug: "self-host-upgrading", label: { zh: "升级", en: "Upgrading" } },
      { slug: "self-host-backups", label: { zh: "备份与恢复", en: "Backup and restore" } },
    ],
  },
  {
    title: { zh: "配置服务器", en: "Configure your server" },
    pages: [
      { slug: "self-host-accounts", label: { zh: "登录与账号", en: "Sign-in and accounts" } },
      { slug: "self-host-models", label: { zh: "模型接入", en: "Models" } },
      { slug: "self-host-integrations", label: { zh: "工具与集成", en: "Tools and integrations" } },
      { slug: "self-host-inbound-email", label: { zh: "Bot 邮箱地址", en: "Bot email addresses" } },
      { slug: "self-host-meetings", label: { zh: "会议 Bot", en: "Meeting bots" } },
      {
        slug: "self-host-sandbox-providers",
        label: { zh: "电脑提供商", en: "Computer providers" },
      },
      { slug: "self-host-docker-computers", label: { zh: "Docker 电脑", en: "Docker computers" } },
      { slug: "computer-runtime", label: { zh: "电脑运行时", en: "Computer runtime" } },
      { slug: "self-host-storage", label: { zh: "存储与加密", en: "Storage and encryption" } },
      { slug: "self-host-clients", label: { zh: "应用与客户端", en: "Apps and clients" } },
      { slug: "self-host-billing", label: { zh: "计费", en: "Billing" } },
      { slug: "self-host-observability", label: { zh: "日志与监控", en: "Logs and monitoring" } },
      { slug: "self-host-audit-log", label: { zh: "审计日志", en: "Audit log" } },
      {
        slug: "self-host-restricted-network",
        label: { zh: "受限网络", en: "Restricted networks" },
      },
    ],
  },
];

/** The words the docs pages draw themselves. They come in the two languages the docs do. */
export const DOCS_COPY = {
  title: { zh: "文档", en: "Docs" },
  brand: { zh: "Rakazo x 无影", en: "Rakazo x Wuying" },
  language: { zh: "语言", en: "Language" },
  openApp: { zh: "进入应用", en: "Open app" },
  contents: { zh: "目录", en: "Contents" },
  onThisPage: { zh: "本页内容", en: "On this page" },
  previous: { zh: "上一篇", en: "Previous" },
  next: { zh: "下一篇", en: "Next" },
  source: { zh: "在 GitHub 上查看本页", en: "View this page on GitHub" },
  englishOnly: { zh: "英文", en: "English" },
  missingTitle: { zh: "没有这篇文档", en: "No such page" },
  missingAction: { zh: "回到文档首页", en: "Back to the docs" },
  loadFailed: { zh: "文档没有加载出来。", en: "The page did not load." },
  retry: { zh: "重试", en: "Try again" },
} as const satisfies Record<string, Text>;

export const CALLOUT_LABELS: Record<DocsLanguage, Record<DocCallout, string>> = {
  zh: { note: "说明", tip: "提示", important: "重要", warning: "注意", caution: "警告" },
  en: { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" },
};
