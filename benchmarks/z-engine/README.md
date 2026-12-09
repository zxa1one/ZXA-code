# Z Engine Benchmark 1.0

从仓库根目录使用 Node.js 24 运行。各版内核应按对应源码标签各自构建。每个路径指向该版本的 `dist-electron/index.js`。

```sh
npm run build:engine
npm run benchmark:engine -- /path/to/results 5 /path/to/v2/dist-electron/index.js /path/to/v3/dist-electron/index.js dist-electron/index.js
```

每次运行建立新的临时项目、会话目录和本机 HTTP 模拟提供方。报告包含 JSON、CSV、Markdown、任务完成率 SVG 和失败记录。以上脚本的内置场景均使用模拟 API。输入和输出估算分别记录，无观测的推理和缓存 Token 保存为 `null`。时延含本机 IPC、工具及模拟提供方，RSS 为基准进程池采样峰值。

旧引擎没有对模型开放委派工具时，该场景列为不支持。评估共同能力时应排除这些样本。真实模型评测须单列授权服务、固定版本、预算和消费记录。

macOS 上可以单独对比计算器桌面任务的逐次调用、同轮多工具调用和批量操作。

```sh
node benchmarks/z-engine/desktop.mjs /path/to/baseline/dist-electron/index.js dist-electron/index.js
```

对照使用本地脚本模拟模型与计算器，通过真实内核记录 HTTP 请求数、发送字节数与桌面工具调用数，并检查模拟计算器的结果是否为 703。字节数可用于比较请求体开销，真实模型的 Token、时延和桌面操作成功率需要单独实测。

## 与 OpenCode 使用同一真实模型

构建内核后，用 OpenCode 2.x 和同一个支持工具调用的 Chat Completions 模型运行两份相同的临时项目。脚本在两边完成后检查原有测试文件是否保留，并独立重跑测试。

```sh
ZXA_BENCH_MODEL=your-model ZXA_BENCH_URL=https://your-provider.example/v1 node benchmarks/z-engine/compare-real.mjs
```

通过环境变量 `ZXA_BENCH_KEY` 提供服务凭据，或者在 macOS 上通过 `ZXA_BENCH_LOCAL_PROVIDER` 选择 ZXA code 中已配置的提供方。也可用 `ZXA_BENCH_OPENCODE` 指定 OpenCode 可执行文件。真实请求可能产生费用，每边最多十次。脚本按客户端输出时延、请求数、通过状态和上游用量。仅统计含用量的响应，缺失时为 `null`。
