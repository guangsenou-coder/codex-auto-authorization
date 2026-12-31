# Third-party notices / 第三方组件说明

本项目根目录 `LICENSE` 只适用于本项目拥有的代码和文档，不会把第三方组件重新许可为 MIT。Windows 便携版中未修改的解释器、依赖、证书库和原生运行库各自保留原许可证、版权、NOTICE 与限制。以下是技术清单和归属索引，不是法律保证，也不代表上游为本项目背书。

## 实际分发范围

源码仓库不包含 `runtime/`。便携版构建时从单独提供、已安装依赖的 Windows 运行目录复制它，并完整保留运行库自带的许可文件；本目录还留有便于查看的副本。Chrome、Edge 和 cloudflared 不随包分发，使用它们时遵循各自条款。

| 组件 | 本次便携运行库实核 | 许可/归属位置 |
|---|---|---|
| CPython | 3.11.9，Windows AMD64 | `runtime/LICENSE.txt`；`third_party/cpython-3.11.9-LICENSE.txt` |
| OpenSSL | 3.0.13 | Apache-2.0；`third_party/openssl-3.0.13-LICENSE.txt` |
| SQLite | 3.45.1 | SQLite 作者公有领域声明；`third_party/sqlite-3.45.1-NOTICE.txt` |
| libffi | CPython v3.11.9 外部库清单对应 3.4.4 | `third_party/libffi-3.4.4-LICENSE.txt`；Python 原许可亦保留 |
| Node.js | v26.14.0，Playwright driver 自带 | `runtime/Lib/site-packages/playwright/driver/LICENSE`；`third_party/node-v26.14.0-LICENSE.txt` 含其内嵌第三方告知 |
| Playwright Python | dist-info 1.65.3 | 对应 dist-info 的 Apache-2.0 文件 |
| Playwright driver/core | package.json 1.65.2 | `playwright-core-1.65.2-LICENSE.txt`、`-NOTICE.txt`、`-ThirdPartyNotices.txt`；包内原文亦保留 |
| `_distutils_hack` 片段 | 与 setuptools 65.5.0 的两个源码文件换行归一后相同；运行目录没有 setuptools dist-info | `third_party/setuptools-65.5.0-LICENSE.txt`，MIT，保留 Jason R. Coombs 版权 |
| Microsoft C/C++ Runtime | vcruntime140.dll / vcruntime140_1.dll 文件版本 14.38.33126.1 | 非 MIT；`third_party/microsoft-visual-cpp-runtime-2015-2022-LICENSE.txt` 与下方官方条款/可分发清单 |

### Python 依赖元数据版本

- **blinker 1.9.0** — `third_party/blinker-1.9.0.dist-info__LICENSE.txt`
- **certifi 2026.11.20** — `third_party/certifi-2026.11.20.dist-info__licenses__LICENSE`
- **charset-normalizer 3.5.3** — `third_party/charset_normalizer-3.5.3.dist-info__licenses__LICENSE`
- **click 8.5.1** — `third_party/click-8.5.1.dist-info__licenses__LICENSE.txt`
- **Flask 3.1.3** — `third_party/flask-3.1.3.dist-info__licenses__LICENSE.txt`
- **greenlet 3.5.6** — `third_party/greenlet-3.5.6.dist-info__licenses__LICENSE`, `third_party/greenlet-3.5.6.dist-info__licenses__LICENSE.PSF`
- **idna 3.22** — `third_party/idna-3.22.dist-info__licenses__LICENSE.md`
- **itsdangerous 2.2.0** — `third_party/itsdangerous-2.2.0.dist-info__LICENSE.txt`
- **Jinja2 3.1.6** — `third_party/jinja2-3.1.6.dist-info__licenses__LICENSE.txt`
- **MarkupSafe 3.0.4** — `third_party/markupsafe-3.0.4.dist-info__licenses__LICENSE.txt`
- **playwright 1.65.3** — `third_party/playwright-1.65.3.dist-info__licenses__LICENSE`
- **PyOTP 2.12.5** — `third_party/pyotp-2.12.5.dist-info__licenses__LICENSE`
- **requests 2.34.2** — `third_party/requests-2.34.2.dist-info__licenses__LICENSE`, `third_party/requests-2.34.2.dist-info__licenses__NOTICE`
- **urllib3 2.8.1** — `third_party/urllib3-2.8.1.dist-info__licenses__LICENSE.txt`
- **Werkzeug 3.1.9** — `third_party/werkzeug-3.1.9.dist-info__licenses__LICENSE.txt`

certifi 的证书是公开 CA 信任根，不是用户私钥；其 MPL-2.0 文本保留在对应文件。greenlet 同时保留 MIT 与 PSF-2.0 许可。依赖目录内既有许可与 NOTICE 不会因为增加本索引而被移除或替代。

## 版本差异与历史引用说明

- Playwright 的 Python distribution 元数据为 **1.65.3**，随带 driver 的 `package.json` 为 **1.65.2**。这里分别报告读取到的值，不伪装成同一个版本；没有为补告知而替换已测试的二进制。
- 此 CPython 是嵌入式 Windows 分发。包内没有 Tcl/Tk DLL、`_tkinter.pyd`、tkinter 或旧 `html_lib` 模块；Python 通用 LICENSE 尾部提及的 `docs/license.tcltk` / `docs/license.html_lib` 不表示这些组件被另外打入本包。通用 LICENSE 全文仍原样保留。
- Microsoft 运行库保持原文件不变。其分发和使用受 Microsoft 对应条款约束，不能按本项目 MIT 解释；重新构建或重新分发的人应自行核对其适用授权。
- 清单记录分发中可读取到的版本，不是完整软件供应链或安全审计。构建脚本不联网更新依赖；若换运行目录，需重新核对各组件和归属。`third_party/COMPONENTS.json` 留有许可副本的来源和 SHA-256。

## 官方来源

- [CPython v3.11.9 外部库清单](https://raw.githubusercontent.com/python/cpython/v3.11.9/PCbuild/get_externals.bat)
- [Python Windows embedded distribution](https://docs.python.org/3.11/using/windows.html#the-embeddable-package)
- [OpenSSL 3.0.13 LICENSE](https://raw.githubusercontent.com/openssl/openssl/openssl-3.0.13/LICENSE.txt)
- [SQLite copyright / public-domain statement](https://www.sqlite.org/copyright.html)
- [libffi 3.4.4 LICENSE](https://raw.githubusercontent.com/libffi/libffi/v3.4.4/LICENSE)
- [setuptools 65.5.0 LICENSE](https://raw.githubusercontent.com/pypa/setuptools/v65.5.0/LICENSE)
- [Node.js v26.14.0 LICENSE](https://raw.githubusercontent.com/nodejs/node/v26.14.0/LICENSE)
- [Microsoft Visual C++ Runtime 2015–2022 terms](https://visualstudio.microsoft.com/license-terms/vs2022-cruntime/)
- [Visual Studio 2022 redistribution list](https://learn.microsoft.com/en-us/visualstudio/releases/2022/redistribution)

Microsoft 许可文本的 UTF-8 副本由官方页面链接的 DOCX 可见正文段落提取，仅规范化段落空白；官方原文及来源文档摘要见 `COMPONENTS.json`。


## 界面字体

`static/cloudlight-inter.woff2` 为现有 Inter 字体资源，随附原始 SIL Open Font License 1.1：`static/cloudlight-inter-LICENSE.txt`。清晰玻璃版还包含 MiSans 中文字形文件（static/seaglass-29feb205/ 下的 han-1.woff2、han-2.woff2 和 han-3.woff2）。随附 [MiSans 原始许可](./third_party/MiSans-LICENSE.pdf)。

## 视觉资源

本仓库的 MIT 许可适用于项目代码。字体、第三方素材和依赖各自保留原有许可与权利归属。界面示意图使用虚构数据。
