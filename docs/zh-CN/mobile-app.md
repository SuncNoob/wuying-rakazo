# 移动应用

[English](../mobile-app.md) | 简体中文

在手机上与 Bot 对话、回答它们的问题、查看它们的电脑并接听通话。

## 安装

- iPhone、iPhone Duo 和 iPad：[App Store](https://apps.apple.com/app/rakazo/id6801531099)。
- Android：[Google Play](https://play.google.com/store/apps/details?id=com.rakazo.app)。

你也可以在 Web 或桌面应用的账户菜单中选择**获取移动应用**。

## 登录

使用你的 rakazo.com 账户登录。要改用自己的服务器，在登录界面点按**使用自定义服务器**并输入它的地址。对于本地网络中的服务器，请按照[在同一网络中连接手机（英文）](../self-host-clients.md#connecting-a-phone-on-the-same-network)操作；通过 Tailscale 连接时，请按照[通过 Tailscale 连接手机（英文）](../self-host-clients.md#connecting-a-phone-over-tailscale)操作。手机无法访问桌面应用的**这台电脑**服务器；见[桌面端“这台电脑”服务器（英文）](../self-host-clients.md#desktop-this-computer-servers)。

你切换到过或切换离开的自定义服务器都会列在该界面上，因此点按一下就能切换回去（保留最近的五个，包括正在使用的那个；按住其中一个可将其移除）。应用同一时间只登录一个服务器：要使用另一个，请先退出登录，从登录界面打开服务器界面并选择它，然后在那里登录。更换服务器会让设备退出上一个服务器的登录，详见[应用与客户端（英文）](../self-host-clients.md#connect-mobile-clients)。

## 你可以做什么

- 与 Bot 和群组对话，附加照片、文件或相机拍摄的内容，并用说话代替打字。
- 回答问题和[审批](./approvals.md)，并保存 Bot 请求的凭据。
- 打开 Bot 的资料页查看它的**电脑**和设置，或前往**例行任务**[创建或编辑例行任务](./routines.md#在移动端)。
- 使用屏幕键盘接管 Bot 的电脑。
- 给 Bot 打电话，或在 Bot 呼叫你时接听。见[语音与通话](./voice-and-calls.md)。
- 在设置中连接应用，管理技能、模型、语音、审批、聊天应用和你的保管库。

第一次发送内容时，应用会请求许可，以便把内容共享给你的服务器所使用的 AI 服务。之后可以在设置的 **AI 数据共享**中查看或撤回该许可。

在 iPad、展开的 iPhone Duo 或 Android 平板上，对话列表会一直显示在打开的对话旁边。

如果不想要触感反馈，请在设置中关闭**触感反馈**。

## 仍只在 Web 和桌面端提供的功能

- [示范任务](./skills.md)。
- 让 Bot [使用你自己的电脑](./desktop-app.md)。

## 通知

Bot 在完成任务或需要输入时会通知你，可以在每个 Bot 的设置中通过**完成任务或需要输入时**单独控制。

在 iOS 上，实时活动会在锁定屏幕和灵动岛中显示正在工作的 Bot。使用 App Store 版本连接自托管服务器时，实时活动不可用；见 [APNs 要求（英文）](../self-host-clients.md#mobile-incoming-calls)。

在 Android 上，设置中的**通知**还可以让你选择接收哪些类型的通知，包括 Bot 运行时的实时工作状态。

## 快捷指令与 Siri

在 iPhone 上，Rakazo 会向“快捷指令”、Siri 和操作按钮添加以下操作：

- **给 Bot 发消息（Message Bot）**和**询问 Bot（Ask Bot）**：发送一条消息。“询问 Bot”还会返回回复。
- **录制消息（Record Message）**：说话，然后停顿或再按一次，就会把消息发送给你上次打开过对话的那个 Bot。进度会显示在灵动岛和锁定屏幕上。
- **打开 Bot（Open Bot）**、**开始语音对话（Start Voice Chat）**和**运行例行任务（Run Routine）**。

## 分享给 Bot

在 iOS 上，打开其他应用的共享表单并选择 **Rakazo**，即可分享文本、链接、图片或文件。选择一个 Bot 后会打开对话，分享的内容已放在草稿中，发送前请先检查。

在 Android 上，可以从其他应用把文本、图片、音频、视频、PDF 或文件分享到 Rakazo。选择一个 Bot 后会打开对话，分享的内容已放在草稿中，发送前请先检查。
