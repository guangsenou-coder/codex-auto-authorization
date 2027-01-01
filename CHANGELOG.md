# Changelog

## 晴湾 · 浅天蓝工作台

[新版界面与交互实录](./docs/clear-glass/README.md)

- 默认打开浅天蓝静态背景。侧栏使用同一套矢量轮廓，保留状态图标的颜色差异。动态场景和玻璃材质仍在「外观」里。
- 列表不再因屏幕位置改变行底色。悬停、键盘焦点和真正的勾选分别显示，取消勾选后恢复原色。
- 修正切换外观后未选项发白、拖动透镜后遗留白圈，以及键盘取消滑动后残留的高亮。
- 窄窗口工具条改到内容上方，不再悬浮覆盖行尾。调整了详情、帮助和设置窗口的文字、间距与按钮对齐。
- 补充八个窗口的截图、选择状态对照、可播放的动图和无声 MP4。所有画面均使用虚构示例。

## 清晰玻璃版（上一版）

- 与工作台程序一起提供十组动态壁纸、两种取景方式和四种玻璃材质。
- 调整导航、数据表、空列表和八个弹窗的文字对比度与高分屏显示。功能图标采用矢量图形。
- 按压形变跟随接触位置，选中项拖动时保持图文定位。外观预览使用独立缩略图，避免重复解码全尺寸壁纸。
- [程序文件与静态资源的 SHA-256 校验清单](./docs/clear-glass/SHA256SUMS.txt)对应本页「下载完整源码 ZIP」解压后的文件。校验时请保留原始换行符。

## v3.6.3 · 彩色玻璃界面、字体排版与验证状态修复

### 本次解决的问题
- **字号、粗细及留白不统一**：统一标题、账号、状态、按钮、表单与说明文字层级；保留彩色渐变、玻璃边缘和动态效果。中文优先使用本机 Noto Sans SC / 苹方 / 微软雅黑；不下载或安装字体。便携包包含现有 Inter 字体及原许可证。
- **主操作、进度和停止入口不好找**：一键处理留在账号列表工具栏，范围、运行进度、停止入口在列表附近；处理设置使用抽屉面板。保留导入、独立网页检查、导出和复制功能。
- **邮箱验证被超时或停止覆盖**：保留已明确观察到的挑战类型，不再只剩含糊的“待继续”；本轮未确认时只显示历史提示，不把历史当当前结果。
- **没有收码链接的账号反复后台重试**：当前已明确要求邮箱验证码且未配置收码时跳过后台处理，保留手动邮箱验证入口。独立网页检查结果不覆盖 Codex 结果。
- **筛选数量和一键处理数量不一致、含义不清**：显示全池/所选处理范围、可处理数量和跳过数量；筛选仍只改变列表，勾选才限定批次。

### 功能与边界
两/三/四段导入、按账号公网 HTTPS 收码链接、密码→TOTP 优先、最多 20 路自动并发、独立 ChatGPT 网页检查、Cockpit / CPA / sub2api 导出均保留。不包含真实账号、密码、TOTP、Cookie、令牌、数据库或运行日志。

需要官方邮箱验证码的账号，仍须具备邮箱访问权限；TOTP 不能替代邮箱码，不绕过 CAPTCHA、短信或其他官方验证。不保证账号可用性或官网未来兼容性。

### 安装与升级
1. 下载 `codex-auto-authorization-v3.6.3-windows-x64.zip`，完整解压到新目录。
2. 如旧版正在运行，先等待任务结束，再用旧目录 `停止工具.cmd` 退出。**只关闭网页不会停止服务。**
3. 双击新目录 `启动工作台.cmd`，打开 `http://127.0.0.1:8765/`。
4. 同一台 Windows、同一用户默认沿用 `%LOCALAPPDATA%/CodexBatchAuthorizer` 的原有数据；不要删除该目录。启动器不会默默复用不兼容旧服务。
5. 发给朋友只发此干净 ZIP，不要附上个人运行目录。需要 Chrome 或 Edge；Python 与依赖已经随包提供。

### 验证说明
本版源于已完成 415 项 Python、14 组前端及 17 项 DOM 检查的版本；发布前另对公开源码、ZIP 完整性及干净解压后的本地 HTTP 入口进行检查。测试使用合成数据，不代表真实账号已重新登录成功。


## 3.6.1 - Share-import / launcher compatibility

- Strict HTTP/JSON/service/version/capability checks before reusing a running local service.
- Incompatible or unrelated listeners produce a clear finite message without opening the wrong parser, spawning a conflicting app, or stopping active work.
- Explicit shutdown waits for both OAuth and web-check queues. Stale launcher state cannot terminate a process when no service is listening.
- Regression tests for escaped HTTPS schemes, trailing NBSP/ordinary whitespace, password preservation, mixed legacy/four-field rows, and preview privacy.
- Source and portable builds use the same launcher logic; only runtime paths differ.

### Verification scope

The Windows source test suite, UI tests, independent portable extraction, strict launcher mocks, and local HTTP preview have been exercised with synthetic records. No real account credentials are included. These checks do not establish third-party account availability or future upstream login compatibility.


## v3.6.2 按账号收码链接兼容

第四段使用该账号自带的完整公网 HTTPS 收码链接，路径与查询参数原样保留，不再只允许一个服务域名。兼容 `icmail.jipwo.com/v1/code?token=...` 的 `code` / `mailbox_id` 响应和旧接口。

通用接口可返回 JSON 专用 `code`、`verification_code`、`otp` 字段（可位于 `data` 对象），或仅包含六位验证码的纯文本。保留前导零，不从复杂 HTML 或邮件全文猜数字。陌生/不明确响应不会伪造收码成功。

仍先密码→TOTP，官网额外要求邮箱码才提交备用新码；要求基线或可信时间戳，拒绝重复旧码、错误收件人和变更的邮箱标识。预览不联网取码，不写入账号；代码不记录完整收码链接。

本机/内网/IP直连地址、网址内用户名密码、非 HTTPS、非标准端口和重定向不会被读取。
