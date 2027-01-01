# Codex 账号工作台

Windows 本地工作台。左侧按状态找账号，中间查看列表和详情，右侧选择导出范围。新版默认使用浅天蓝的 **晴湾**，也可以在「外观」中切换到动态玻璃。

[**下载源码**](https://github.com/guangsenou-coder/codex-auto-authorization/archive/refs/heads/main.zip)　·　[从源码运行](#从源码运行)　·　[动效实录](./docs/clear-glass/README.md#交互实录)　·　[窗口图册](./docs/clear-glass/README.md#窗口图册)　·　[更新记录](./CHANGELOG.md)

[![晴湾工作台全貌。左侧分类与计数，中间显示账号、套餐、状态、最近更新和操作，右侧为导出与管理。](./docs/clear-glass/workbench.png)](./docs/clear-glass/workbench.png)

### 这次改了什么

- **选中更明确。** 滚动列表时，未勾选的行不再变白。真正选中时，勾号、浅蓝行底和左侧标记同时出现。[查看示例](./docs/clear-glass/selection.png)
- **小窗口看得全。** 常用工具移到内容上方，避免遮挡列表末行。[查看窄窗口](./docs/clear-glass/compact.png)
- **动静可以选。** 默认静态背景不加载影片。打开「外观」，可选 10 个动态场景和 4 种玻璃材质。[查看设置](./docs/clear-glass/appearance.png)

### 按压与折射

<table>
<tr>
<td width="50%"><strong>按住按钮，左右拖动</strong></td>
<td width="50%"><strong>拖动透镜，观察折射</strong></td>
</tr>
<tr>
<td><a href="./docs/clear-glass/pressure.gif"><img src="./docs/clear-glass/pressure.gif" width="100%" alt="海景模式下，按钮上下边沿在鼠标按住的位置局部内收，松开后复位。"></a></td>
<td><a href="./docs/clear-glass/refraction.gif"><img src="./docs/clear-glass/refraction.gif" width="100%" alt="晴湾外观预览中的圆形透镜沿蓝线滑动，经过镜缘的线条随之弯曲。"></a></td>
</tr>
<tr>
<td>凹陷跟随接触位置，按钮文字保持原位，松开后边缘回稳。</td>
<td>移动透镜时只有镜内的线条改变方向，原来的位置不再留下白圈。</td>
</tr>
</table>

[查看分类滑动和动态海面](./docs/clear-glass/README.md#交互实录)　·　[下载 1080p / 60 fps 无声实录](https://raw.githubusercontent.com/guangsenou-coder/codex-auto-authorization/main/docs/clear-glass/tour.mp4)

### 常用窗口

| [导入预览](./docs/clear-glass/import.png) | [账号详情](./docs/clear-glass/detail.png) | [外观设置](./docs/clear-glass/appearance.png) |
| :---: | :---: | :---: |
| [![导入账号窗口](./docs/clear-glass/import.png)](./docs/clear-glass/import.png) | [![账号详情窗口](./docs/clear-glass/detail.png)](./docs/clear-glass/detail.png) | [![外观设置窗口](./docs/clear-glass/appearance.png)](./docs/clear-glass/appearance.png) |

[账号验证](./docs/clear-glass/verification.png)　·　[资料修改](./docs/clear-glass/edit.png)　·　[处理设置](./docs/clear-glass/panel.png)　·　[操作确认](./docs/clear-glass/confirmation.png)　·　[使用帮助](./docs/clear-glass/help.png)

> 图片与动图来自离线演示，使用虚构数据。最新界面在 **main** 分支，源码 ZIP 不含 Windows 便携运行环境。[校验清单](./docs/clear-glass/SHA256SUMS.txt)覆盖程序和随附资源，旧版便携包见历史发布。

## 项目说明

**Codex 批量授权 / OAuth 登录 / 2FA·TOTP / 邮箱验证码 / ChatGPT 网页版检查 / Windows 本地账号工作台。**

把账号资料粘贴或导入文件，先预览格式，再一键执行正常的官方授权流程；按本批账号数自动安排并发，最多 20 路。分别记录 **Codex 授权结果** 与 **ChatGPT 网页登录结果**，把符合规则的成功授权导出为 **Cockpit JSON、CPA ZIP 或 sub2api JSON**。

> 名称中的“全自动”指程序自动执行可完成的登录、TOTP、受支持邮箱码、排队、结果核对及导出步骤，**不表示绕过 CAPTCHA、浏览器验证、短信验证、SSO 或任何官方挑战**。遇到仍需本人操作的验证，会保留明确状态和官方窗口入口，不伪造成功。
>
> 独立社区项目，与 OpenAI / ChatGPT / Codex 官方无隶属关系。主服务默认只监听 `127.0.0.1`，不要把账号管理端口转发到公网。仓库、示例及发行包不包含真实账号资料。

**English:** A Windows-local Codex OAuth batch authorization and ChatGPT website sign-in diagnostic workbench. It supports import previews, password/TOTP-first sign-in, supported email-OTP fallback, automatic concurrency up to 20 workers, independent website checks, and eligible-result exports for Cockpit, CPA and sub2api. Official interactive challenges remain user-completed.

[历史 Windows 便携版](https://github.com/guangsenou-coder/codex-auto-authorization/releases) · [完整功能清单](docs/功能清单.md) · [使用与常见问题](docs/使用与常见问题.md) · [安全与隐私](SECURITY.md) · [更新记录](CHANGELOG.md)

## 历史版本 · v3.6.3

彩色玻璃工作台、分层字体排版、列表旁一键处理及进度/停止入口；修复邮箱验证被停止或超时覆盖，以及无收码链接账号反复后台处理的问题。**全部原有导入、网页检查和三种导出功能保留。**

[下载 v3.6.3 Windows 分享包](https://github.com/guangsenou-coder/codex-auto-authorization/releases/tag/v3.6.3) · [更新与升级说明](docs/版本更新-v3.6.3.md)

## 解决什么问题？

| 经常遇到的问题 | 本项目怎么处理 |
| --- | --- |
| 账号资料格式不统一，四段收码链接识别不了 | 两段、三段、四段、Tab、CSV、JSON、可恢复的分行内容；DOCX/TXT/CSV/JSON 文件导入；确认前先预览新增、重复及错误 |
| 几十个账号逐个操作太慢，忘了调整并发 | 自动按本轮实际候选数设置 `min(N,20)` 路；超过 20 个排队补位；可选手动 1–20 路 |
| 密码和 2FA 可以登录，却来回切邮箱验证 | 正常顺序优先密码→身份验证器 TOTP；只有官网后续额外要求邮箱码时，才使用已配置的支持链接 |
| Codex 登录失败，不知道 ChatGPT 网页是否还能用 | 独立后台检查网页版；需要查看时打开该账号自己的官方窗口，核对会话邮箱，不把两种结果混为一谈 |
| 超时、待验证、上次停止被误当成账号停用 | 分开显示原因、原始阶段与下一步；超时/网络错误表示尚未确认，只有明确的官方停用提示才记录停用 |
| 失败后只能重新跑全部账号 | 可勾选批次、单号重试、修正本机资料、打开单号验证窗口；成功结果保留，不默认重复授权 |
| 可用结果还得手动整理给其他软件 | 三种导出格式、全部/筛选/勾选范围、受支持 JSON 复制、本轮结束自动下载合格结果 |
| 发给朋友后启动的似乎还是旧版 | 启动器核对版本与导入能力；不兼容旧服务占用时明确提示，不默默复用旧解析器 |
| 分享软件时担心账号和密钥一起泄露 | 代码与个人运行目录分离；敏感材料由当前 Windows 用户 DPAPI 加密；发行包只带程序 |

## 功能总览

### 1. 导入、预览、去重

- 粘贴账号，或选择 **DOCX / TXT / CSV / JSON** 文件；单文件最多 **2 MB**，单次最多 **500 个账号**。
- 支持旧两段、三段及新四段格式；支持第三栏长期 Base32 TOTP 密钥或支持的 `otpauth://` 链接。
- 四段链接可处理 `https\://` 转义前缀及链接末尾 NBSP/普通空格；**不改密码里的标点、反斜杠或空格**。
- “检查并预览”只显示邮箱、是否配置 2FA/自动收码、重复及错误，不写入账号、不登录、不收码。
- “仅导入”只保存；“导入并开始”只处理本次新增账号。重复邮箱跳过，不静默覆盖旧资料。

### 2. 两个主操作与自动并发

| 主按钮 | 作用 | 默认处理范围 |
| --- | --- | --- |
| **一键处理账号** | 执行 Codex 官方 OAuth 授权流程 | 未勾选时：全部未成功、非正在运行、未明确停用的账号；跳过当前明确需要邮箱码且未配置收码的记录。有勾选时：其中符合条件的所选账号 |
| **邮箱账号登录网页版检查** | 独立登录 ChatGPT 网页，核对账号及可识别套餐 | 未勾选时：同类未解决账号；有勾选时可明确复核所选账号，包括已完成 Codex 或 Codex 提示停用的记录 |

- 自动模式：1 个账号用 1 路，8 个用 8 路，20 个用 20 路，85 个最多同时处理 20 个，其余排队。
- 不继承上一轮手动 1/2/3 路导致后续批次变慢。前后端均限制最多 20 路；并发上限不保证官网接受所有同时登录请求。
- **筛选只改变列表，不自动限定主按钮范围。只处理某一类时，要先“全选当前筛选结果”或逐个勾选。**

### 3. 密码 / TOTP / 邮箱验证

- 官网提供正常密码方式时优先选择一次，提交密码后再处理身份验证器 TOTP，不反复切换方式或重复提交。
- 已配置支持的收码链接时，官网在正常密码流程之后额外要求邮箱码，才尝试读取可信的新码；有限轮询、排除旧码/过期码，每次登录最多提交一个新邮箱码。
- 第四段按账号自己的完整公网 HTTPS 收码链接读取，不再固定域名；支持旧接口、icmail 以及专用 JSON 验证码字段/纯六位文本。HTML 等未知返回格式保留人工处理，详见文末 v3.6.2 说明。
- 无链接、收码失败、验证码不可确认或官方另需人工验证时，保留待验证状态；可在官方可见窗口继续。

### 4. 网页检查、继续窗口、重试与停止

- Codex 成功要求真实回调、令牌交换及身份匹配；网页成功要求官方网页会话邮箱匹配。**网页能登录不等于 Codex 已授权，Codex 成功也不等于网页检查已完成。**
- 账号行/详情提供开始、重试、去验证、修正本机资料，以及独立的“检查这个账号的网页版”。
- 网页结果需要继续时，用 **“继续网页登录”** 打开对应账号窗口；同一窗口仍在时用 **“查看登录窗口”** 复用，不重新登录。网页继续入口遇到其他队列运行时通常会禁用，需等待或先停止队列。
- Codex 的 **“打开官方验证窗口”** 固定只处理选中的单号、并发 1 路；如果后台任务正在运行，用户点击后程序会先请求停止后台并等待退出，再打开该账号窗口。它不会未经点击自动结束别的批次，也不能靠反复点击代替完成官网验证。
- **停止本轮任务**会停止本轮授权/网页任务并保留已成功结果；未完成项保留已经观察到的验证原因；未识别到具体挑战的中断项标为待继续。重新一键处理或单号重试会发起新的正常检查，并非恢复旧浏览器到任意中间页。
- 某些页面/加载异常有有限自动复核，不是无限重试，不会后台无限冲击需要人机或邮箱确认的页面。

### 5. 账号管理、诊断与导出

- 邮箱搜索、状态/套餐筛选、排序、10/20/50/100 条分页；表头选本页，也可跨页全选当前筛选结果。
- 详情显示 Codex/网页结果、套餐原标签及来源、有限错误码、阶段与最近记录；套餐标签不是实时额度或账单查询。
- 修正未成功账号的**本机密码与 TOTP 长期密钥**，旧值不回显，留空保持原样；不是改官网密码，当前界面不编辑邮箱或收码链接。
- “导出问题清单”导出邮箱、原因和下一步，不含密码、2FA 或授权凭据。
- 删除所选账号有二次确认；只删除本工具记录及保存的授权结果，不注销官网账号、不删除已下载文件。**界面无法恢复已删记录，操作前自行备份。**
- 导出支持 **Cockpit Tools JSON / CPA 每号独立 JSON 的 ZIP / sub2api JSON**；可选全部合格、当前筛选或仅勾选，支持的格式可复制 JSON。
- 明确 **Free/Trial** 与 **Business ProLite (`self_serve_business_prolite`)** 排除导出但不删除账号。其他成功记录仍须通过令牌、身份和有效期校验；未知套餐不会冒称 Plus/Pro。
- 默认勾选“本轮完成后自动下载合格结果”；按本轮 Codex 任务及启动时选定格式下载，需保持工作台页面打开。无合格结果不生成空文件，之后仍可手动导出。

### 6. 本地运行与可选高级功能

- 主应用只监听本机，使用同源/CSRF 防护；登录材料保存在个人运行目录，用当前 Windows 用户 DPAPI 加密。
- 使用现有 Windows HTTP/HTTPS 系统代理，环境代理为后备；浏览器与令牌交换使用一致路线。没有内置代理池、自动换 IP 或防风控承诺。
- 启动、检查状态、停止、环境检查和复制合格结果的 CMD 辅助入口均保留。状态/就绪检查严格核对本版版本及能力，停止辅助等待授权和网页双队列退出。
- 保留可选 **临时、鉴权、只读远程查看网关** `remote_workspace.py`：不是公开管理后台，不开放登录任务、编辑、删除或凭据导出；需额外准备官方 cloudflared，详细说明见[文档](docs/使用与常见问题.md#可选临时只读远程查看)。默认不会启动。

## 快速开始：Windows 便携版

1. 在 [Releases](https://github.com/guangsenou-coder/codex-auto-authorization/releases) 下载 Windows 便携 ZIP，**完整解压**，不要在压缩包内直接运行。
2. 本机安装 Chrome 或 Edge；双击 `启动工作台.cmd`。便携包自带 Python 和依赖。
3. 点“导入账号”→粘贴资料或选文件→“检查并预览”→“导入并开始”。
4. 等本轮处理；需要看网页时勾选目标账号，点“邮箱账号登录网页版检查”，必要时“继续网页登录”。
5. 选择 Cockpit / CPA / sub2api 和导出范围，下载或复制合格结果。

当前应用版本为 **`3.6.3-verification-state-ux`**。关闭网页不等于停止服务；退出请用同目录 `停止工具.cmd`。新版提示旧服务占用时，先在旧版停止任务并退出服务，再启动新版，不会自动结束未知进程或删除账号。

## 从源码运行

要求 **Windows、Python 3.11 或更新的兼容版本、Chrome/Edge**。依赖锁定在 `requirements.txt`，源码仓库不包含便携 Python runtime。

```powershell
git clone https://github.com/guangsenou-coder/codex-auto-authorization.git
cd codex-auto-authorization
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -X utf8 app.py
```

打开 <http://127.0.0.1:8765/>。使用源码虚拟环境时，也可指定启动器解释器：

```powershell
$env:CODEX_BATCH_PYTHON = (Resolve-Path .\.venv\Scripts\python.exe).Path
.\启动工作台.cmd
```

默认个人数据位于 `%LOCALAPPDATA%\CodexBatchAuthorizer`，与代码目录分开。可在启动前设置 `CODEX_BATCH_RUNTIME`，或直接使用 `app.py --runtime-root ... --port ...`；详细启动参数见 `app.py --help`。**配套 CMD 启动器固定使用本机 8765，改用其他端口时请手动管理该独立实例。**

DPAPI 数据绑定原 Windows 用户，不能把个人运行目录当成跨电脑分享包；更新源码不应覆盖个人运行数据。

## 导入格式

每行一个账号，以下仅为字段说明，不是可用凭据：

```text
邮箱----密码
邮箱----密码----2FA长期Base32密钥
邮箱----密码----2FA长期Base32密钥----邮箱收码链接
```

第三栏不是当前六位动态码；第四栏不是任意邮箱网站。文本、CSV、JSON、Word 表格等细节见[使用文档](docs/使用与常见问题.md#导入格式与边界)。不要在 Issue 或截图中公开真实资料。

## 状态怎么理解？

| 显示/结果 | 正确含义与下一步 |
| --- | --- |
| 待处理 | 资料已保存，尚未完成本次检查；点一键处理或单号开始 |
| 正在处理 / 排队 | 本轮任务未结束；看活跃数、排队数和阶段，不要反复启动 |
| 待继续（上次已中断） | 停止、取消或程序重启后的未完成任务；**不是停用** |
| 可导出 | Codex 授权完成且符合当前导出策略；下载时还会核验令牌 |
| 已登录·不导出 | 授权成功，但套餐被导出策略排除；记录仍保留 |
| 等邮箱 / 短信 / 浏览器 / 人机验证 | 尚需该官方步骤；用支持的邮箱后备或官方可见窗口完成，不当作失败账号直接丢弃 |
| 登录超时 / 网络异常 | **尚未确认是否能登录**；检查网络、代理和当前页面后有限重试 |
| Codex 提示停用（网页待核） | Codex 授权页结果；可明确选择该号独立检查网页版，不等同于已核实网页停用 |
| 网页版：可登录 | 此次官方网页会话邮箱已匹配；不是 OAuth 导出凭据 |

“本轮已处理”仅表示任务已经结束，**不是这一批全部登录成功**。更多错误与处理方法见 [FAQ](docs/使用与常见问题.md#常见问题与排查)。

## 测试与验证范围

当前公开源码已实跑 **382 项 Python 测试、13 组 UI 测试通过**。使用合成资料、模拟授权器或本地浏览器夹具，覆盖新旧格式、隐私边界、自动并发、官方挑战续接、停止、导出及新版启动器；不需要真实账号或登录密钥。

```powershell
python -X utf8 -m unittest discover -s tests -p "test_*.py"
Get-ChildItem tests\ui-*.mjs | Where-Object Name -ne 'ui-fixture.mjs' | ForEach-Object {
  node $_.FullName
  if ($LASTEXITCODE) { throw "UI test failed" }
}
```

UI 测试需要 Node.js；浏览器夹具需要本机 Chrome/Edge 和 Windows 原生能力。测试通过不代表所有真实账号都能登录，也不保证上游页面、套餐字段或第三方导入格式未来不变。不能把超时认定为账号“死亡”。

## 文档与反馈

- [完整功能清单：入口、范围、条件及限制](docs/功能清单.md)
- [使用与常见问题：安装、导入、重试、状态、导出、代理、升级](docs/使用与常见问题.md)
- [安全与隐私](SECURITY.md)
- [更新记录](CHANGELOG.md)

反馈问题请写清应用版本、Windows/浏览器版本、入口操作、有限错误码及**脱敏**截图。不要提交密码、TOTP 种子、专属收码链接、Cookie、令牌、数据库或导出账号文件。项目名称和上述关键词用于准确描述用途，不承诺搜索引擎排名或账号成功率。

## 许可证

项目代码见 [LICENSE](LICENSE)；第三方依赖见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## v3.6.2 按账号收码链接兼容

第四段使用该账号自带的完整公网 HTTPS 收码链接，路径与查询参数原样保留，不再只允许一个服务域名。兼容 `icmail.jipwo.com/v1/code?token=...` 的 `code` / `mailbox_id` 响应和旧接口。

通用接口可返回 JSON 专用 `code`、`verification_code`、`otp` 字段（可位于 `data` 对象），或仅包含六位验证码的纯文本。保留前导零，不从复杂 HTML 或邮件全文猜数字。陌生/不明确响应不会伪造收码成功。

仍先密码→TOTP，官网额外要求邮箱码才提交备用新码；要求基线或可信时间戳，拒绝重复旧码、错误收件人和变更的邮箱标识。预览不联网取码，不写入账号；代码不记录完整收码链接。

本机/内网/IP直连地址、网址内用户名密码、非 HTTPS、非标准端口和重定向不会被读取。
