# 应用图标与品牌说明

Pi Workbench 是个人使用的非官方 Pi 桌面客户端，与 Pi 或 Earendil 无官方
隶属、赞助或背书关系。

## 应用图标（ChatGPT 绘制）

本项目当前的应用图标由 **ChatGPT 绘制**：石墨灰色（约 `#363940`）的 π 字形，
右腿折成工作台台面，斜置的淡蓝紫笔记本电脑与右上角紫蓝圆点构成
「人 + 设备」的意象，整体读作「π + workbench」。

- 设计源图：`docs/icon-reference/pi-workbench-logo-source.png`（白底，下半部分带
  `pi Workbench` 字样，**不进入任何产物**）
- 生成脚本：`tools/make-icons.py`——只裁切源图上方的图形标志
  （`y=366..753`），把文字行整段丢弃，再按最近墨色投影把白底重抠为 alpha，
  得到边缘无光晕的透明标志
- 应用内品牌图：`apps/desktop/src/assets/pi-mark.png`（透明底 + 均匀留白；
  侧栏与「设置 → 关于」在图片下垫一层白色小圆角徽章，使石墨灰字形在浅色、
  羊皮纸和暗色主题下都清晰）
- 桌面图标：`apps/desktop/src-tauri/icons/`（白色圆角方砖 + 冷灰发丝描边，
  含多尺寸 `.ico`、`.icns` 与 Windows Store 全套 PNG；16px 标题栏和暗色
  任务栏都保持锐利）
- 检视图：`python tools/preview-icons.py` 生成
  `icons/preview-sizes.png`（各尺寸在浅/深底上的放大与 1:1 对照）和
  `icons/preview-transparent.png`（透明标志在四种底色上的可读性）

## 历史说明

0.1.0 至 0.1.1 期间，应用曾直接使用 Pi 官方 Press Kit 的彩色标志作为
图标（获取日期 2026-11-15）。为避免公开分发时的商标问题，其后替换为
自绘的「折纸 π」彩虹渐变标志；当前开发版已改用上述由 ChatGPT 绘制的
石墨灰标志。旧设计源稿 `docs/icon-reference/pi-workbench-icon-board.png`
仅作历史留存，不再参与构建。

"Pi" 及其官方标志归其相应权利人所有。本项目不主张拥有这些标志，也不
将代码许可证视为对品牌标识使用范围的额外授权。MIT 许可证仅覆盖本项目
的代码与美术作品，不授予使用 Pi 官方品牌的任何权利。

## 内置 pi agent 的再分发

安装包附带一份 [pi coding agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)
（© 2025 Mario Zechner，MIT License）。MIT 允许再分发，条件是随附许可
证文本与版权声明，本项目按以下方式履行：

- `vendor-pi/LICENSE`：随安装包分发的 MIT 许可证原文（另存于
  `docs/third-party/pi-agent-LICENSE.txt`）
- `tools/vendor-pi.ps1`：从 npm registry 拉取指定官方发布包（`--ignore-scripts`），
  使用 npm registry 的 SHA-512 完整性值校验后再解包，不修改包内容
- README「致谢」段落注明上游项目

应用"设置 → 关于"提供来源说明，安装包附带 `branding-notice.txt`。
