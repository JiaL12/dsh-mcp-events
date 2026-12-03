# 在 Windows 上安装

## 从 npm 安装

使用 DSH 0.2.2-rc.5 自带的 CLI。首次使用先打开一次 Desktop 初始化，再完全退出，然后在 PowerShell 安装：

```powershell
dsh plugin --profile desktop add dsh-mcp-events@1.0.0
```

[npm 包页面](https://www.npmjs.com/package/dsh-mcp-events/v/1.0.0)

## 从本地安装包安装

如果 Desktop 的 CLI 已加入 PATH，下载正式安装包后，先按下文初始化并退出 Desktop，然后在下载目录执行以下两条命令。

```powershell
dsh plugin --profile desktop add .\dsh-mcp-events-1.0.0.tgz --ignore-scripts
dsh plugin --profile desktop list dsh-mcp-events --depth 0
```

从源码根目录打开 PowerShell。安装器会打包、调用 Desktop 自带的 CLI，然后检查已安装的插件包。默认寻找正在运行的 Desktop 或默认安装目录。若 DSH 装在其他盘，把环境变量 `DSH_DESKTOP_DIR` 指向含 `DeepSeek Harness.exe` 的目录。

```powershell
.\scripts\install.ps1
# 已有压缩包时
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-1.0.0.tgz
```

首次使用请先打开一次 Desktop，使其初始化 profile。欢迎界面中可以选择「添加 API Key → 稍后配置」进入主窗口。仅记录事件和 Dry Run 可以在配置模型前使用。等任务结束后完全退出再安装。默认安装到 desktop profile，初始订阅为空。要在隔离目录试装，在新的 PowerShell 中把 `DSH_HOME` 指到新目录后执行。SDK 用户可加 `-Profile sdk`。全新的独立目录优先用自动初始化的 SDK profile。

## 升级、回退和卸载

在可信源码目录运行安装器，保留上一版安装包及其校验值。在 Desktop 暂停订阅，等在途任务结束后退出宿主，再备份该 profile 的 `cordis.patch.yml`、私有队列数据库及同目录的 SQLite 辅助文件。已有订阅保留原 ID、游标和唤醒记录。RC2 首次修改已有投递目标时会将队列标为 schema 5；回退 RC1 请恢复修改前的配套备份。

```powershell
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-1.0.0.tgz
.\scripts\install.ps1 -Action Verify
# 选用上一版可信安装包回退
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-0.9.0-dev.1.tgz
.\scripts\install.ps1 -Action Uninstall
```

卸载会核对包和 bundle 注册均已移除，并保留 profile 覆盖配置及私有回执。使用示例中的按 ID 覆盖配置时，卸载后该配置留存，宿主不再加载插件；重新安装会再次应用它。如果自行添加过独立的插件加载条目，请同时停用那一条。恢复旧数据库也会回退游标和去重记录。如果备份后有新投递，应保留最新队列，逐项核对上游记录再恢复订阅。回退到没有鉴权复核机制的旧版时，请保持相关订阅暂停。
