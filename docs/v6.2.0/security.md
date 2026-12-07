# Z Engine 3.1 安全边界

## 信任与数据流

Electron 主进程持有模型和 GitHub 凭据。渲染进程启用 context isolation 和 sandbox，IPC 检查发送者来自应用主窗口。模型、扩展代码和工具响应都属于不可信输入。工作区路径由当前会话决定，扩展消息无法重新指定项目。

扩展包安装时只复制实际执行的入口和清单。SHA-256 把两份输入与用户确认绑定。更新后旧工具授权与旧版本绑定，已注册的版本变化会中止进行中的调用。包指纹用来发现文件变化，发布者签名与信任登记仍是独立工作。

## 扩展宿主

经 Linux 运行时自检后，每次扩展调用在私有 Bubblewrap 进程中执行。系统沙箱使用独立用户、PID 和网络命名空间，仅挂载 Node 运行时及系统动态库。沙箱根只读。宿主环境不会随扩展启动继承。seccomp 限制新进程，rlimit 对地址空间、CPU 和文件描述符设硬限制。自检尝试访问临时目录里的普通测试文件、连接本机临时监听器，检查继承环境、创建子进程结果和实际资源限制。

JSON RPC 使用一次性调用标识和私有管道。宿主校验方法、字段、消息大小及并发数量，并将工作区读取固定到当前项目。文件读取在 Linux 上复核已打开的描述符，目录读取绑定已验证的目录描述符。调用许可会在执行前及返回前复核；结果和扩展日志会脱敏。审计记录只保留扩展 ID、RPC 方法、结果及时间。关闭、更新、取消和超时会回收宿主进程及私有 PID 命名空间。

macOS 与 Windows 的扩展执行当前保持阻断。macOS 通用命令仍使用原有 Seatbelt 后端。Windows 通用命令不会接受通过环境变量指定的未验证程序，也不会进入 Linux 参数构造逻辑。

## Windows 原生验证范围

[AppContainer](https://learn.microsoft.com/en-us/windows/win32/secauthz/appcontainer-isolation)、[受限令牌](https://learn.microsoft.com/en-us/windows/win32/api/securitybaseapi/nf-securitybaseapi-createrestrictedtoken)和 [Job Object](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)分别涉及进程身份、补充令牌限制和资源/生命周期控制。仓库中的原生探测程序启动固定的 Windows 测试子进程，检查 AppContainer SID、零声明能力和 Job 成员资格。它不接受任意命令。实际测试结果须分别来自 x64 和 ARM64。

生产接入还需实现可回收的工作区 ACL、按安装路径与签名验证的启动器，以及路径和进程树测试。在这些条件满足前维持 fail-closed。

## 未完成的安全验收

- macOS 独立扩展宿主及资源限制的实机验证。
- Windows 生产启动器、工作区 ACL、受限令牌和符号链接/Junction 的实机边界验证。
- 通用 Linux 命令仍会挂载工作区，文件级凭据隔离与扩展宿主的边界不同。需要继续验证实际写入和并发路径替换。
- 完整的 Electron 导航、MCP/Hooks 及恢复流程审计。当前负向测试覆盖具体用例，覆盖率目标需按模块验证。
- 正式更新签名与信任根部署。清单验证代码可在测试中使用独立密钥，客户端自动安装保持关闭。
