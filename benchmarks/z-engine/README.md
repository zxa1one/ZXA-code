# Z Engine Benchmark 1.0

从仓库根目录使用 Node.js 24 运行。各版内核应按对应源码标签各自构建。每个路径指向该版本的 `dist-electron/index.js`。

```sh
npm run build:engine
npm run benchmark:engine -- /path/to/results 5 /path/to/v2/dist-electron/index.js /path/to/v3/dist-electron/index.js dist-electron/index.js
```

每次运行建立新的临时项目、会话目录和本机 HTTP 模拟提供方。报告包含 JSON、CSV、Markdown、任务完成率 SVG 和失败记录。由于缺少真实服务授权，此工具的内置场景均使用模拟 API。输入和输出估算分别记录，无观测的推理和缓存 Token 保存为 `null`。时延含本机 IPC、工具及模拟提供方，RSS 为基准进程池采样峰值。

旧引擎没有对模型开放委派工具时，该场景列为不支持。评估共同能力时应排除这些样本。真实模型评测须单列授权服务、固定版本、预算和消费记录。

macOS 上可以单独对比计算器桌面任务的逐次调用、同轮多工具调用和批量操作。

```sh
node benchmarks/z-engine/desktop.mjs /path/to/baseline/dist-electron/index.js dist-electron/index.js
```

对照使用本地脚本模拟模型与计算器，通过真实内核记录 HTTP 请求数、发送字节数与桌面工具调用数，并检查模拟计算器的结果是否为 703。字节数可用于比较请求体开销，真实模型的 Token、时延和桌面操作成功率需要单独实测。
