# 晴湾与动态玻璃

[返回项目首页](../../README.md)　·　[窗口图册](#窗口图册)　·　[改变外观](#改变外观)　·　[查看实录](#交互实录)

打开工作台时，中央保留一块明亮的阅读区。主要操作使用浅蓝色，状态由图标、文字和颜色共同标明。以下画面全部来自离线示例，账号与数字仅作界面展示。

[![浅天蓝晴湾工作台，显示八行示例账号](./workbench.png)](./workbench.png)

## 交互实录

[![动态海面、分类选择和长按钮按压的循环实录](./motion.webp)](https://raw.githubusercontent.com/guangsenou-coder/codex-auto-authorization/main/docs/clear-glass/tour.mp4)

[下载完整 MP4](https://raw.githubusercontent.com/guangsenou-coder/codex-auto-authorization/main/docs/clear-glass/tour.mp4)　·　11.5 秒　·　1920 × 1080　·　60 fps　·　无声

| 时间 | 看哪里 |
| --- | --- |
| 0–1.5 秒 | 选用「晴海雏菊」后，水面和雏菊缓慢移动，前景列表保持稳定。 |
| 1.5–3.5 秒 | 左侧选择条随鼠标下移，松手后停在「待处理」。文字不跟着边框拉伸。 |
| 6.7–9 秒 | 「复制 JSON」的上下边缘局部下陷，受压点随鼠标从左走到右，松开后恢复。 |

<table>
<tr><td width="39%" rowspan="2"><img alt="拖动分类选择条并松手的局部回放" src="./category.webp" width="100%"></td><td width="61%"><img alt="按住复制按钮，拖动再松手" src="./pressure.gif" width="100%"></td></tr>
<tr><td><img alt="在外观面板拖动透镜，观察蓝色引导线折射" src="./refraction.gif" width="100%"></td></tr>
</table>

**试一下**　在左侧分类间拖动后松开。拖出分类区再松手，或拖动中按 Esc，会保留原选项。在「外观」中拖动圆形透镜，可以直接比较「原图」和「玻璃」。

## 看清当前选择

下图只有第三行被勾选。左边的蓝条、勾号和行底同时出现。滚动列表、移开鼠标或把焦点移到搜索框，都不会替你勾选其他行。

[![只有第三行的复选框勾选，整行带有浅蓝底和蓝色左边线](./selection.png)](./selection.png)

| 分类与工具 | 窄窗口 |
| :---: | :---: |
| [![侧栏图标及文字](./navigation.png)](./navigation.png) | [![窗口变窄后，常用工具移至列表上方](./compact.png)](./compact.png) |

## 窗口图册

点击图片可查看原尺寸。首次打开、列表为空时，可以从页面中央找到「导入账号」。

[![空列表和导入入口](./first-launch.png)](./first-launch.png)

### 导入与查看

| [导入账号](./import.png) | [账号详情](./detail.png) |
| --- | --- |
| [![导入账号，粘贴与选择文件两个入口](./import.png)](./import.png) | [![账号详情，当前状态在上，信息按两列排列](./detail.png)](./detail.png) |
| 导入方式位于顶部，预览和确认分开放置。 | 当前状态在上方，检查结果和套餐信息分栏排列。 |

### 验证与资料

| [账号验证](./verification.png) | [资料修改](./edit.png) |
| --- | --- |
| [![等待确认时的账号验证窗口](./verification.png)](./verification.png) | [![资料修改窗口与保存按钮](./edit.png)](./edit.png) |
| 待确认事项、步骤和当前进度集中在同一窗口。 | 字段和说明一一对应，取消与保存位于底部。 |

### 处理、确认与帮助

<table>
<tr><td width="43%" rowspan="2"><a href="./panel.png"><img src="./panel.png" alt="处理设置与导出结果两个页签" width="100%"></a></td><td width="57%"><a href="./confirmation.png"><img src="./confirmation.png" alt="操作确认弹窗" width="100%"></a></td></tr>
<tr><td><a href="./help.png"><img src="./help.png" alt="使用帮助的分步提示" width="100%"></a></td></tr>
</table>

## 改变外观

**日常阅读**　默认的「晴湾」使用静态浅天蓝背景。上方只显示当前选择，取消「自动」后不会残留白色底块。想回到起点，可点「恢复默认」。

[![晴湾的外观面板，含背景、玻璃材质、配色和可拖动的透镜](./appearance.png)](./appearance.png)

**动态壁纸**　在「外观」中选择场景，或点「启用动态」。可以调整全景与近景、风力或流速、景深和画质。选择海面后，可用「暂停动态」停在当前画面。

[![晴海雏菊模式下的材质选择、动态开关和折射预览](./glass-controls.jpg)](./glass-controls.jpg)

| [晴海雏菊](./seaglass.jpg) | [月下白樱](./blossom.jpg) |
| :---: | :---: |
| [![蓝绿色海面和漂浮的白色雏菊](./seaglass.jpg)](./seaglass.jpg) | [![深蓝夜色与白色花枝](./blossom.jpg)](./blossom.jpg) |
| **[灯下初雪](./winter.jpg)** | **[幽蓝海隙](./coast.jpg)** |
| [![街灯下的雪夜](./winter.jpg)](./winter.jpg) | [![海隙远处的天光](./coast.jpg)](./coast.jpg) |

**偏好少动效**　可以保留静态晴湾，或使用系统的「减少动态效果」。实际流畅度取决于窗口大小、浏览器及显卡。预览中的 60 fps 是实录文件的帧率。

[回到项目首页](../../README.md)　·　[使用与常见问题](../使用与常见问题.md)　·　[更新记录](../../CHANGELOG.md)
