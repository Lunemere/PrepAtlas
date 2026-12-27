<div align="center">

<img src="build/icon.png" width="112" alt="PrepAtlas 图标">

# PrepAtlas

**把课件、作业和往年题，整理成知识文档、题库和题型解法**

本地备考软件 · 资料以 Markdown 保存在自己的电脑上 · 使用本机的 Claude Code 或 Codex

[![最新版本](https://img.shields.io/github/v/release/Lunemere/PrepAtlas?label=%E7%89%88%E6%9C%AC&color=1f58c9)](https://github.com/Lunemere/PrepAtlas/releases/latest)
![Windows 10 / 11 x64](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-1f58c9)
![界面语言：中文和英文](https://img.shields.io/badge/%E7%95%8C%E9%9D%A2-%E4%B8%AD%E6%96%87%20%2F%20English-1f58c9)
[![许可证 Apache-2.0](https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-Apache--2.0-6b7280)](LICENSE)

[**下载**](https://github.com/Lunemere/PrepAtlas/releases/latest) · [功能](#功能) · [快速开始](#快速开始) · [使用 AI](#使用-ai) · [数据与隐私](#数据与隐私) · [开发](#开发)

<br>

<img src="docs/images/problem.png" alt="刷题界面：左侧是文档和题目列表，中间是题干、参考解答和我的想法，右侧是围绕这道题的 AI 对话">

</div>

## 它怎么工作

```mermaid
%%{init: {"theme": "neutral"}}%%
flowchart LR
    A[课件] --> T[转写与核对]
    B[作业 · 往年题] --> T
    T --> D[知识文档]
    T --> P[题库与解答]
    D --> K[知识图谱]
    P --> K
    P --> M[题型与解法]
```

导入 PDF、图片、PPTX 或 DOCX，AI 先把它们转写成可以编辑的文字和公式。课件整理成文档，题目自动切分、配上答案，挂到对应的小节，再从中提炼知识卡和题型。

## 功能

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/document.png" alt="知识文档界面">
<h3>知识文档</h3>
把课件整理成按章节组织的文档。每一节都标出来源页码，对应的题目直接挂在下面。
</td>
<td width="50%" valign="top">
<img src="docs/images/home.png" alt="科目概况界面">
<h3>题库与进度</h3>
作业和往年题按题切分，按题号配上答案卷；没有答案的由 AI 解答。答题卡显示刷到了哪里。
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/images/graph.png" alt="知识图谱界面">
<h3>知识图谱</h3>
从对话或文档选段提炼知识卡，用前置、推导、易混等关系连起来，一键自动排版。
</td>
<td width="50%" valign="top">
<img src="docs/images/playbook.png" alt="题型与解法界面">
<h3>题型与解法</h3>
选几道同类题，AI 比较它们的解法，归纳出识别特征和通用步骤。逐项确认后才写入，可以整体撤销。
</td>
</tr>
</table>

刷题时还可以：

- **先想再看**：题干固定在上方，解答默认折叠。
- **边做边问**：每道题有自己的标签、想法和 AI 对话。
- **截图录题**：按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 粘贴截图，就能录入一道新题。

## 快速开始

1. 到 [Releases](https://github.com/Lunemere/PrepAtlas/releases/latest) 下载：

   | 文件 | 适合 |
   | :--- | :--- |
   | `PrepAtlas-Setup-<版本>.exe` | 安装到电脑 |
   | `PrepAtlas-<版本>-x64.zip` | 免安装，解压后运行 `PrepAtlas.exe` |

2. 首次打开时，依次选择资料库文件夹、准备 AI、新建科目。
3. 点击“导入资料”，选择课件、作业或往年题。

> [!NOTE]
> 安装包目前没有数字签名，Windows 可能提示“未知发布者”。

界面语言首次打开时跟随系统，之后可以在设置窗口左下方切换。AI 写的内容（解答、知识卡、题型等）使用界面语言，资料原文不翻译。

## 使用 AI

PrepAtlas 不直接调用模型接口，而是启动本机的 agent：

| 你的情况 | 怎么做 |
| :--- | :--- |
| 已有 Claude Code 或 Codex | 软件会自动检测，可以沿用现有的登录或接口设置，也可以另填 API Key |
| 两者都没有 | 点击“下载并安装”，从 Anthropic 官方服务器下载 Claude Code（约 320 MB，可断点续传） |

转写、整理、解题、校验、对话等任务可以分别指定不同的配置。转写也可以改用 [MinerU](https://mineru.net)，适合页数多的资料。

<details>
<summary><b>软件内安装的 Claude Code 放在哪里，怎么卸载</b></summary>

<br>

它放在 PrepAtlas 自己的数据文件夹（`%APPDATA%\PrepAtlas\agents`），不修改系统 PATH，也不影响电脑上已有的版本。

在“设置 → agent 与 API”中可以卸载。卸载 PrepAtlas 时默认保留数据文件夹，如果不想留下它，请先在软件里卸载。

</details>

## 数据与隐私

| 内容 | 位置 |
| :--- | :--- |
| 资料、文档、题目、卡片、题型、对话 | 你选择的资料库文件夹 |
| 设置、加密的密钥、索引、任务进度、备份、日志 | `%APPDATA%\PrepAtlas` |

- **随时可以带走**：内容以 Markdown 和原文件的形式保存，可以用其他编辑器打开。
- **自动备份**：每天第一次修改前备份文本内容，保留最近 7 份。原始资料和配图不在备份内。
- **密钥加密**：API Key 和 MinerU Token 由操作系统加密后保存在本机。
- **发送前询问**：使用 AI 功能时，相关资料会发送给你选择的服务商。勾选“不再询问”后，对同一服务商不再提示。

> [!WARNING]
> agent 处理资料时可以执行命令。软件让它在单独的临时文件夹中运行，只放入所需文件的副本，但不能完全排除越界操作。请不要导入来源可疑的文件。

## 开发

需要 Node.js 22.13 以上。

```bash
npm install
npm run dev         # 开发模式
npm run typecheck   # 类型检查
npm test            # 单元测试
npm run dist:win    # 生成 Windows 安装包，输出到 release/
```

`npm run dist:win` 请在 Windows 上运行，或在 GitHub Actions 中手动触发“Windows 构建”。

想调整 AI 的写法，改 `prompts/` 里对应的文件即可，例如 `solve.md` 是解题，`playbook.md` 是归纳题型。重新运行 `npm run dev` 或打包后生效。

<details>
<summary><b>代码结构</b></summary>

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
docs/images/    README 截图
build/ scripts/ 打包用的图标和脚本
m0/             早期的技术验证脚本与样例
```

</details>

<details>
<summary><b>发布新版本</b></summary>

<br>

先改版本号并提交，再推送同名标签。GitHub Actions 会测试、打包并创建 Release；标签与 `package.json` 的版本号不一致时不会发布。

```bash
npm version 1.0.1 --no-git-tag-version
git commit -am "chore: 发布 1.0.1"
git tag v1.0.1
git push origin main v1.0.1
```

</details>

## 许可证

[Apache-2.0](LICENSE)。安装目录中的 `resources/THIRD_PARTY_LICENSES.txt` 列出了第三方组件的许可证。
