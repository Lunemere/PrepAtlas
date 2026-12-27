# PrepAtlas

把课件、作业和往年题整理成知识文档、题库和题型解法的本地备考软件（Windows 10 / 11，x64）。

- **导入**：PDF、图片、PPTX、DOCX。由本机的 Claude Code 或 Codex 转写，也可以用 MinerU。
- **题目**：作业和往年题转写完就按题切分，直接出现在“题目”里，并按题号配上答案卷的答案；没有答案的题由 AI 解答。转写稿有疑点时，先核对再解答。
- **知识文档**：把课件整理成带来源页码的文档，题目自动挂到对应的小节。
- **刷题**：题干固定在上方，解答默认折叠；每道题有自己的标签、想法和 AI 讨论；`Ctrl+V` 粘贴截图即可录题。
- **知识图谱**：从对话或文档选段提炼知识卡，自动排版，可以突出显示前置知识。
- **题型与解法**：一道题可以归入多个题型；按标签选几道同类题，AI 会比较它们的解法，归纳出题型的识别特征和通用步骤，逐项确认后才写入，并可整体撤销。

所有内容都以 Markdown 和原文件的形式保存在你选择的文件夹里，可以用其他编辑器打开。

## 安装

运行 `PrepAtlas-Setup-<版本>.exe`，或解压 `PrepAtlas-<版本>-x64.zip` 后直接运行 `PrepAtlas.exe`。安装包目前没有数字签名，Windows 可能提示“未知发布者”。

首次打开时依次选择资料库文件夹、准备 AI、新建科目。

界面有中文和英文两种，在设置窗口左下方切换，首次打开时跟随系统语言。AI 自己写的内容（解答、知识卡、题型等）使用界面语言，资料原文不翻译。

## 使用 AI

PrepAtlas 不直接调用模型接口，而是启动本机的 agent：

| 情况 | 做法 |
| :--- | :--- |
| 电脑上已有 Claude Code 或 Codex | 自动检测到后，可以沿用它现有的登录或接口设置，也可以另填 API Key |
| 两者都没有 | 点击“下载并安装”，从 Anthropic 官方服务器下载 Claude Code（约 320 MB，可断点续传） |

软件内安装的 Claude Code 放在 PrepAtlas 自己的数据文件夹（`%APPDATA%\PrepAtlas\agents`），不修改系统 PATH，也不影响电脑上已有的版本。它在“设置 → agent 与 API”中卸载；卸载 PrepAtlas 时默认保留数据文件夹，如果不想留下它，请先在软件里卸载。

转写、整理、解题、校验、对话等任务可以分别指定不同的配置。API Key 和 MinerU Token 由操作系统加密后保存在本机。

使用 AI 功能时，相关资料会发送给你选择的服务商，发送前会询问，勾选“不再询问”后对同一服务商不再提示。agent 处理资料时可以执行命令：软件让它在单独的临时文件夹中运行，只放入所需文件的副本，但不能完全排除越界操作，请不要导入来源可疑的文件。

## 数据位置

| 内容 | 位置 |
| :--- | :--- |
| 资料、文档、题目、卡片、题型、对话 | 你选择的资料库文件夹 |
| 设置、加密的密钥、索引、任务进度、备份、日志 | `%APPDATA%\PrepAtlas` |

索引可以随时在设置中重建。每天第一次修改前自动备份文本内容，保留最近 7 份；原始资料和配图不在备份内。

## 开发

需要 Node.js 22.13 以上。

```bash
npm install
npm run dev         # 开发模式
npm run typecheck
npm test
npm run dist:win    # 生成 Windows 安装包，输出到 release/
```

`npm run dist:win` 请在 Windows 上运行，或在 GitHub Actions 中手动触发“Windows 构建”。

代码结构：

```text
prompts/        所有提示词，每个任务一个 .md 文件
main/           主进程
  core/         设置、日志、任务队列
  agent/        调用 Claude Code 和 Codex
  library/      资料库文件的读写与索引
  materials/    转写：agent、MinerU、Office 文件
  study/        题目、解答、知识卡、题型、对话、整理
ui/             界面
  app/          入口、状态、与主进程的通信
  components/   共用组件
  materials/ study/ knowledge/ playbooks/ settings/    各个页面
shared/         主进程和界面共用的类型、转写稿切分、中英文文案
preload/        界面可以调用的接口
tests/          单元测试
build/ scripts/ 打包用的图标和脚本
m0/             早期的技术验证脚本与样例
```

想调整 AI 的写法，改 `prompts/` 里对应的文件，例如 `solve.md` 是解题，`playbook.md` 是归纳题型。改完重新运行 `npm run dev` 或打包后生效。

## 许可证

[Apache-2.0](LICENSE)。安装目录中的 `resources/THIRD_PARTY_LICENSES.txt` 列出了第三方组件的许可证。
