# Z Engine Benchmark 1.0

从仓库根目录使用 Node.js 24 运行。各版内核应按对应源码标签各自构建。每个路径指向该版本的 `dist-electron/index.js`。

```sh
npm run build:engine
npm run benchmark:engine -- /path/to/results 5 /path/to/v2/dist-electron/index.js /path/to/v3/dist-electron/index.js dist-electron/index.js
```

每次运行建立新的临时项目、会话目录和本机 HTTP 模拟提供方。报告包含 JSON、CSV、Markdown、任务完成率 SVG 和失败记录。由于缺少真实服务授权，此工具的内置场景均使用模拟 API。输入和输出估算分别记录，无观测的推理和缓存 Token 保存为 `null`。时延含本机 IPC、工具及模拟提供方，RSS 为基准进程池采样峰值。

旧引擎没有对模型开放委派工具时，该场景列为不支持。评估共同能力时应排除这些样本。真实模型评测须单列授权服务、固定版本、预算和消费记录。
