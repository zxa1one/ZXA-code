# ZXA code v6.2.1 · Patch Update

基于 v6.2.0（Z Engine 3.1）的体验与分类修复版本：

- **修复 macOS 进入/返回设置页右侧全透明问题**：为右侧主视图容器固定不透明画布背景 `bg-canvas`，并移除外层与内层设置页切换中与 `React.lazy` 冲突的 `AnimatePresence mode="wait"`，彻底消除 macOS 透明窗口下切换设置页卡住透明的问题。
- **修复自定义 OpenAI 兼容端点中 Qwen 等模型被误分到 OpenAI (GPT) 列表的问题**：模型分类改为优先按模型名称本身识别品牌（`qwen` / `qwq` / `tongyi` 归入通义千问，`deepseek`、`glm`、`kimi`、`minimax`、`claude`、`gemini`、`gpt-/o1/o3/o4` 各自归位），不再被 `custom-openai` 协议标识劫持。
