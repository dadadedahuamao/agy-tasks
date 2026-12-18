<div align="center">
  <img src="plugins/agy-tasks/assets/logo.svg" width="72" height="72" alt="Agy Tasks Logo" />
  <h1>Agy Tasks（任务看板）</h1>
  <p><strong>面向 Antigravity 客户端与 <code>agy</code> 命令行的跨项目任务看板插件</strong></p>
  <p>客户端整页与会话侧栏联动、<code>/agy-tasks</code> 本地安全网页、Gemini 模型与推理强度、4 档权限控制、等你处理收件箱、Git Worktree 隔离、单实例常驻后台与终端互斥同步</p>
  <p>
    <a href="https://github.com/dadadedahuamao/agy-tasks"><img src="https://img.shields.io/badge/Version-v1.6.5-2563eb" height="20" alt="Version v1.6.5" /></a>
    <img src="https://img.shields.io/badge/Antigravity-App%20%2B%20agy%20CLI-0f172a" height="20" alt="Antigravity App + agy CLI" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933" height="20" alt="Node.js >= 20" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-475569" height="20" alt="Platform" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-All%20Rights%20Reserved-d97706" height="20" alt="License All Rights Reserved" /></a>
  </p>
  <p>
    <a href="#界面预览">界面预览</a> |
    <a href="#主要功能">主要功能</a> |
    <a href="#双端体验与安全机制">双端体验</a> |
    <a href="#权限体系与后台机制">权限与后台</a> |
    <a href="#安装升级与卸载">安装与卸载</a> |
    <a href="#配置快捷键与数据说明">配置与数据</a> |
    <a href="#开发与测试">开发与测试</a> |
    <a href="#更新日志">更新日志</a>
  </p>
</div>

<p align="center">
  <img src="docs/prototype/screens/board.png" alt="Agy Tasks 任务看板主界面" width="100%" />
</p>

> Antigravity 官方插件架构实现，客户端与 `agy` 命令行共用同一个单实例本机后台。把多个项目的需求写成任务交给 `agy` 执行，将命令授权、提问拍板、文件变更与验收统一收口到一块看板里处理，所有数据仅保存在用户目录 `~/.agy-tasks`。

---

## 界面预览

### 提示词建单

选择项目，填写需求或粘贴截图，点击「创建会话执行」。会话核对需求后逐项建单。「执行中」默认立即启动任务，「待执行」默认仅保存到看板。新会话通过 agy 接收原生图片附件，可在看板答复授权或提问。首轮结束并释放会话锁后，自动在终端打开同一会话。

<p align="center">
  <img src="docs/prototype/screens/prompt.png" alt="在所选项目创建会话执行建单" width="85%" />
</p>

<table>
  <tr>
    <th width="50%">深色主题与执行动态详情抽屉</th>
    <th width="50%">新建任务：Gemini 模型、推理强度与 4 档权限</th>
  </tr>
  <tr>
    <td>
      <img src="docs/prototype/screens/detail-dark.png" alt="深色主题执行动态详情抽屉" width="100%" />
      <p>客户端内自动跟随浅色/深色主题（网页版支持三档手动切换）；右侧详情抽屉实时展示活动波纹、耗时、会话预览与聚合后的操作动态流。</p>
    </td>
    <td>
      <img src="docs/prototype/screens/new-task.png" alt="新建任务表单" width="100%" />
      <p>直接选择客户端项目、最近在 <code>agy</code> 用过的目录或磁盘文件夹，两列配置执行位置/工作树、Gemini 模型、推理强度、4 档权限与优先级，支持粘贴图片与多条验收标准。</p>
    </td>
  </tr>
  <tr>
    <th>「等你处理」收件箱聚合视图</th>
    <th>命令授权与交互式决策卡片</th>
  </tr>
  <tr>
    <td>
      <img src="docs/prototype/screens/inbox.png" alt="等你处理收件箱视图" width="100%" />
      <p>第四种专属视图：把所有待授权、待回答、待确认方案与待验收任务按卡片流集中展开，从上到下一次性快速清空，无需逐个切换目录。</p>
    </td>
    <td>
      <img src="docs/prototype/screens/permission.png" alt="命令授权请求详情" width="100%" />
      <p>当 <code>agy</code> 请求运行命令或敏感操作时，高亮呈现具体命令与工作目录，支持直接在看板里点击「允许一次 / 以后都允许 / 拒绝」。</p>
    </td>
  </tr>
  <tr>
    <th>Antigravity 会话侧边面板联动</th>
    <th>命令行 <code>/agy-tasks</code> 本地安全网页</th>
  </tr>
  <tr>
    <td>
      <img src="docs/prototype/screens/side.png" alt="会话侧边面板窄屏模式" width="100%" />
      <p>在对话右侧辅助面板中同步打开任务看板，自动识别并优先筛选当前项目，窄面板自适应纵向堆叠布局，边对话边跟进后台任务。</p>
    </td>
    <td>
      <img src="docs/prototype/screens/web.png" alt="命令行打开的本地安全浏览器看板" width="100%" />
      <p>在 <code>agy</code> 命令行输入 <code>/agy-tasks</code> 自动拉起仅本机可访问的一次性口令安全网页，标签页标题实时显示 <code>(N)</code> 待处理计数提醒。</p>
    </td>
  </tr>
  <tr>
    <th>列表分组视图</th>
    <th>周时间线排期视图</th>
  </tr>
  <tr>
    <td>
      <img src="docs/prototype/screens/list.png" alt="列表分组视图" width="100%" />
      <p>按「待处理 → 进行中 → 未开始 → 已完成」分组表格呈现任务编号、项目、分支/工作树、优先级与更新时间，提供一键执行与处理入口。</p>
    </td>
    <td>
      <img src="docs/prototype/screens/timeline.png" alt="周时间线排期视图" width="100%" />
      <p>按周（周一至周日）甘特条展示所有排期任务与当前时刻参考线，支持跨周翻页与一键回到本周。</p>
    </td>
  </tr>
  <tr>
    <th>Git 文件变更增量统计</th>
    <th>内置关于与 GitHub 问题反馈</th>
  </tr>
  <tr>
    <td>
      <img src="docs/prototype/screens/files.png" alt="文件变更增删行数统计" width="100%" />
      <p>基于任务启动时 <code>HEAD</code> 与工作区基线计算本次增量增删行数（<code>+add / -del</code>），自动过滤启动前已有脏改动；点击文件可直接在客户端旁或文件管理器中打开。</p>
    </td>
    <td>
      <img src="docs/prototype/screens/feedback.png" alt="问题与建议反馈弹窗" width="100%" />
      <p>点击标题「任务看板 ⌄」进入关于页与三分类反馈表单，自动生成预填 GitHub Issue 链接，超长内容自动切换为 Markdown 预览与一键复制。</p>
    </td>
  </tr>
</table>

---

## 主要功能

- **四种视图与完整工作流**：提供 **看板**（四列拖拽流转 + 未开始列快速新建）、**列表**（按状态分组）、**时间线**（按周排期甘特图）与 **等你处理**（收件箱聚焦清空）四种视图；客户端整页、会话侧边面板与浏览器网页各自独立记住视图、筛选条件、展开抽屉与表单未提交草稿。
- **零门槛选项目与 Git Worktree 隔离**：无需预先添加项目——新建任务时自动汇聚 Antigravity 客户端已有项目、最近在 `agy` 中用过的目录，以及内置支持路径粘贴和面包屑导航的磁盘文件夹选择器；支持在当前目录、已有工作树或新建隔离工作树（`~/.agy-tasks/worktrees/<项目>/agy-001`，分支 `agy/agy-001`）中执行，并支持同目录并发冲突预警与任务后一键「删除工作树」（安全保留分支与已提交内容）。
- **Gemini 专属模型与动态推理强度**：自动探测 `agy` 可用模型，聚焦保留 Gemini 系列并展示专属图标；根据所选模型动态读取并映射推理强度档位（无 / 最低 / 低 / 中 / 高 / 超高 / 最高 / 极高），同时记忆最近一次新建任务的偏好配置。
- **图片附件与大图灯箱**：任务描述（最多 9 张）与每条验收标准（最多 4 张）均支持 `Ctrl+V` 直接粘贴或选图，前端自动压缩（≤ 2000px、≤ 1MB）并分段上传，执行时按编号与原图一并发送给 `agy`；支持灯箱大图左右翻页与孤儿图片定时自动清理。
- **直接对话、授权决策与自然语言建单**：可在看板内直接完成命令授权、回答单选/自定义提问、确认方案、执行中实时插话补充要求、退回修改或验收；也可在任意 Antigravity / `agy` 对话中直接说「在任务看板里新建一个任务」「看看有哪些任务在等我处理」。
- **便捷归档、项目管理与 30 秒撤销**：顶栏直达「归档」按钮支持按完成日期检索、一键恢复及自动归档策略（3 / 7 / 30 天或关闭）；选中单项目时可在项目下拉底部直接将项目从看板移除（保留文件与任务）；验收、重开、归档与恢复均支持 30 秒内一键撤销。

---

## 双端体验与安全机制

### 1. Antigravity 桌面客户端

- **全局侧栏入口**：安装后无需重启，左侧栏直接出现 **「任务看板」**，以整页嵌入运行，明暗主题自动跟随客户端。
- **任务就是左侧的会话**：任务在客户端会话里执行，左侧栏按项目显示「AGY-编号 任务名称」。点击卡片的「打开会话」整页跳转过去，授权、停止和回复都在会话里完成，看板实时显示进度。以前的命令行会话在打开时自动转到客户端，原来的记录不受影响。
- **会话侧边面板**：可在对话中唤起或从右侧辅助面板打开，自动接收当前会话的工作目录并优先筛选该项目，支持点击文件变更项直接在客户端侧栏打开文件视图。

### 2. `agy` 命令行（`/agy-tasks`）与本地网页安全防护

在 `agy` 命令行中输入 `/agy-tasks`（或直接说「打开任务看板」），后台会在终端输出任务概况，并在默认浏览器自动打开本机网页看板。本地网页采用多层安全边界，确保仅允许看板自身打开的本机页面访问：

- **仅回环监听**：只监听 `127.0.0.1`（默认端口 `4717`，冲突自动顺延最多 10 个端口）。
- **一次性地址口令**：打开链接附带 2 分钟有效的一次性随机 Ticket，首次访问即刻作废并 302 跳转去除参数、签发 `HttpOnly; SameSite=Strict` HMAC Cookie。
- **严防跨站访问**：严格校验 `Host`、`Origin`、`Content-Type: application/json`、恒定时间 Cookie 校验以及严格 CSP（禁止嵌入 iframe），直接裸访问无有效会话的端口将返回 403。

### 内置 MCP 工具（自然语言协作）

| 工具名 | 权限属性 | 说明 |
| --- | --- | --- |
| `open_board` | 只读 | 打开任务看板（客户端内打开侧边面板，CLI 中拉起安全网页）并返回任务概况 |
| `create_task` | 写入 | 从自然语言创建任务，支持传入标题、描述、项目、验收标准、优先级、排期、Worktree 与是否立即执行（未指定权限时沿用看板默认设置） |
| `list_tasks` | 只读 | 按状态筛选并列出未归档任务及待处理原因摘要（授权与验收交由用户在看板亲自确认） |

---

## 权限体系与后台机制

### 4 档权限控制

> 以下权限只用于命令行执行。在客户端会话里执行时跟随客户端自己的权限设置，需要授权时在会话里处理。

| 权限选项 | 对应 `agy` 模式 | 含义与边界 |
| --- | --- | --- |
| **逐项确认**（默认） | `default` | 运行命令前先询问；修改文件是否询问遵循 `agy` 自身权限设置 |
| **自动改文件** | `accept-edits` | 项目内的文件直接修改，运行命令前先询问 |
| **自动执行** | `auto` | 可撤销操作直接执行，有风险的操作才询问（仅当前账号与系统支持时显示） |
| **完全放行** | `--dangerously-skip-permissions` | 不经询问即可运行任意命令、改动任意文件（勾选时界面展示醒目风险提示） |

> `agy` 自身已配置的放行规则同样有效，已在 `agy` 中允许的操作不会重复弹窗。

### 单实例后台、常驻模式与终端互斥锁

- **单实例管道与自动热替换**：每个数据目录仅运行一个 `daemon.mjs`（Windows 使用命名管道，macOS/Linux 使用 Unix Socket，通信经 `0600` 口令校验）；插件升级后若后台空闲会自动优雅替换旧后台。
- **关闭 Antigravity / `agy` 时**：
  - 若还有其他窗口或终端加载着插件，另一端会自动接管后台并续跑被打断的任务。
  - 若全部关闭，执行中的任务会安全停下并转入「待处理（执行已中断）」，保留所有已写改动，下次打开点击「继续会话」即可续跑。
- **独立常驻模式（关闭客户端后继续跑任务）**：先在终端启动以下命令并保持窗口打开，看板会自动复用该常驻后台：
  ```powershell
  npm run serve
  ```
- **只用命令行时的互斥锁**：同一会话同时只能在一处写入。从看板点击「在终端里打开」（`agy --conversation <id>`）后，后台会监控会话数据库与 `-wal` 状态并实时同步进度与文件变更到看板，期间看板暂时禁止回复以防冲突，关闭终端窗口后自动恢复看板控制权。

---

## 安装、升级与卸载

> **环境要求**：需已安装并登录 **`agy` 命令行** 与 **Node.js 20+**（`node` 须可在终端直接调用）。若仅安装了 Antigravity 桌面端，仍需安装一次 `agy` CLI（看板通过 `agy acp` 执行任务）。默认采用**官方 Release 发行包独立安装**，无需克隆源码仓库或执行 `npm install`，安装后可直接在插件内一键热更新；如需 Git 独立工作树与增量文件统计，需本机可用 `git`。

### 前置：安装 `agy` 命令行（如尚未安装）

```powershell
# Windows (PowerShell)
irm https://antigravity.google/cli/install.ps1 | iex
```

```sh
# macOS / Linux
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

安装完成后运行 `agy` 完成账号登录。

### 方式一：发给 Agent 自动安装（推荐）

将下面这段提示发给 Antigravity 或其他可执行本地命令的 Agent：

> 请帮我以独立发行包方式安装 Agy Tasks 插件：https://github.com/dadadedahuamao/agy-tasks 。先阅读 README，确认本机已安装并登录 `agy` 命令行和 Node.js 20+，从 `https://github.com/dadadedahuamao/agy-tasks/releases/latest/download/update.json` 获取最新版本、ZIP 下载地址与 SHA-256，下载官方 `agy-tasks-v<版本>.zip` 并校验 SHA-256，解压到临时目录后执行 `agy plugin install "<解压目录>"`（若 Windows 客户端运行中占用目录，逐文件同步到 `~/.gemini/config/plugins/agy-tasks` 并最后写入 `mcp_config.json` 触发热重载），清理临时目录后告诉我安装版本与核验结果。

### 方式二：下载发行包手动安装（独立安装）

1. 前往 [GitHub Releases](https://github.com/dadadedahuamao/agy-tasks/releases/latest) 下载最新的 `agy-tasks-v<版本>.zip`（可对照同页 `SHA256SUMS` 校验完整性）。
2. 将压缩包解压到任意临时目录，在终端执行：

```powershell
agy plugin install "<解压目录>"
```

安装完成后可删除临时解压目录，**无需重启 Antigravity 客户端**，左侧栏会出现「任务看板」；在 `agy` 命令行中输入 `/agy-tasks` 即可使用。

### 升级与卸载

- **插件内一键热更新（推荐）**：独立安装后，插件会定期自动检测新版，也可在顶栏「任务看板 ⌄ -> 关于任务看板」点击「检查更新 / 立即更新」，自动下载校验官方发行包并热替换 `~/.gemini/config/plugins/agy-tasks`（支持 Windows 运行中热升级，失败自动回滚，后台空闲后自动切换新版本）。
- **手动覆盖更新**：从 [GitHub Releases](https://github.com/dadadedahuamao/agy-tasks/releases/latest) 下载新版 ZIP 解压后重新执行 `agy plugin install "<解压目录>"`；若 Windows 客户端占用插件目录导致命令失败，逐文件覆盖 `~/.gemini/config/plugins/agy-tasks` 并将 `mcp_config.json` 放到最后写入以触发热重载。
- **卸载**：
  ```powershell
  agy plugin uninstall agy-tasks
  ```
  卸载与升级**均不会删除** `~/.agy-tasks` 中的任务数据与图片。

<details>
<summary><strong>从源码安装（开发者可选）</strong></summary>

如需基于本地源码调试，可克隆仓库并在目录中执行 `npm run setup`（仓库已提交预构建产物，无需先执行 `npm install`）：

```powershell
git clone https://github.com/dadadedahuamao/agy-tasks.git
cd agy-tasks
npm run setup
```

卸载可执行 `npm run setup -- --remove`。

</details>

---

## 配置、快捷键与数据说明

<details>
<summary><strong>展开查看内置设置、快捷键、环境变量与本机数据目录结构</strong></summary>

### 内置设置与菜单项

| 位置 | 功能 | 说明 |
| --- | --- | --- |
| 顶栏「归档」抽屉 -> 设置 | 自动归档周期 | 可选完成 `3 天` / `7 天（默认）` / `30 天` 后自动归档，或 `从不自动归档` |
| 顶栏「归档」抽屉 | 同步归档会话 | 默认开启。归档或恢复任务时同步归档或取消归档对应的 `agy` 会话，归档后不再出现在 `/resume` 列表；失败时由后台自动重试，需要支持 `agy --hub` 的版本 |
| 标题下拉「任务看板 ⌄」 | 关于、问题反馈、外观切换 | 查看版本与仓库、提交 GitHub 反馈草稿；**浏览器网页版**底部提供「跟随系统 / 浅色 / 深色」三档外观切换 |
| 工具栏「筛选」-> 项目列表底部 | 从看板移除项目 | 仅筛选单个项目且无进行中/待答复任务时显示，移除后磁盘文件与历史任务均保留 |

### 快捷键一览

| 快捷键 | 作用域 | 说明 |
| --- | --- | --- |
| `/` | 看板内 | 聚焦顶部任务搜索框 |
| `N` | 看板内 | 打开「新建任务」弹窗 |
| `Esc` | 看板内 | 逐层关闭最上层浮层 / 抽屉 / 弹窗并归还焦点 |
| `Ctrl+V`（macOS：`Cmd+V`） | 新建/编辑弹窗 | 在任务描述或验收标准中粘贴图片附件 |
| `Enter` / `Shift+Enter` | 会话弹窗 | 发送消息 / 换行 |
| `←` / `→` | 图片大图灯箱 | 切换上一张 / 下一张图片 |

### 环境变量

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `AGY_TASKS_HOME` | `~/.agy-tasks` | 自定义数据存储根目录（任务、图片、工作树、口令、日志） |
| `AGY_TASKS_AGY` | 自动查找 | 显式指定 `agy` 可执行文件或脚本路径（路径不存在时自动回退系统安装位置） |
| `AGY_TASKS_PORT` | `4717` | 本地安全网页看板监听起始端口（仅 `127.0.0.1`，冲突顺延最多 10 次） |
| `AGY_TASKS_GEMINI` | `~/.gemini` | 指定 `.gemini` 目录位置（用于读取客户端项目与会话库，常用于测试） |
| `AGY_TASKS_DEBUG` | （未设置） | 指定调试日志文件路径，记录 MCP `initialize` 能力握手详情 |

### 本机数据目录结构（`~/.agy-tasks`）

| 路径 | 说明 |
| --- | --- |
| `~/.agy-tasks/data/meta.json` | 数据格式版本、自增编号、归档设置、手动目录、隐藏项目与默认模型缓存（高版本数据自动只读保护） |
| `~/.agy-tasks/data/task~<id>.json` | 活跃任务单文件原子持久化（临时文件写入 + 重命名防断电损坏） |
| `~/.agy-tasks/data/arc~<n>.json` | 归档任务按 150KB 分块存储 |
| `~/.agy-tasks/data/ui.json` | 整页 / 侧边 / 网页三端各自独立的界面状态与未提交草稿 |
| `~/.agy-tasks/images/` | 任务原图与 240px WebP 缩略图（自动清理超 24 小时孤儿图片） |
| `~/.agy-tasks/worktrees/<目录名>/t-<编号>` | 看板为任务创建的独立 Git Worktree 目录 |
| `~/.agy-tasks/token` & `daemon.log` | `0600` 权限本地管道握手口令与自动轮转的后台日志（超 1MB 轮转） |
| `~/.gemini/config/plugins/agy-tasks/` | 插件安装目标路径（卸载仅清理此处，不删数据目录） |

</details>

---

## 开发与测试

```powershell
npm install
npm run check
```

| 命令 | 作用 |
| --- | --- |
| `npm run setup` | 安装或热升级插件（无需先运行 `npm install`） |
| `npm run setup -- --remove` | 卸载插件（保留 `~/.agy-tasks` 数据） |
| `npm run serve` | 启动常驻后台守护进程并在浏览器打开看板 |
| `npm run dev` | 构建并使用真实 `agy` 在浏览器调试，数据隔离在 `.demo/` |
| `npm run build` | 构建 `board.html`、`server.mjs`、`daemon.mjs` 与 `LICENSES.txt` 到 `plugins/agy-tasks/dist/` |
| `npm run prototype` | 生成 60 场景单文件交互原型 `docs/prototype/Agy-Tasks.html` |
| `npm run typecheck` | TypeScript 类型检查（`tsc --noEmit`） |
| `npm test` | 运行离线单元测试套件（内置 `test/agy.mjs` 模拟 `agy`，不联网） |
| `npm run check` | 一键完成类型检查、构建与全部单元测试 |

> `plugins/agy-tasks/dist/` 产物随仓库提交，供构建官方发行包及源码模式开发安装使用。

- 架构与设计文档：[docs/设计说明.md](docs/设计说明.md)（架构图、状态流转、14 条核心工程取舍）
- 交互原型：[docs/prototype/Agy-Tasks.html](docs/prototype/Agy-Tasks.html)
- 第三方开源组件：Preact（MIT）、Lucide（ISC）、Geist（OFL-1.1），许可全文随构建产物附带于 `plugins/agy-tasks/dist/LICENSES.txt`。

---

## 更新日志

### v1.6.5
- 更新推送浮卡顶部固定展示插件名称（`Agy Tasks · 任务看板`），全状态下快速辨识待更新插件
- 修复后台已更新但前端页面停留在旧缓存时版本显示错位的问题，自动提示后台新版本并支持一键刷新页面
- 同步三端统一版本号至 v1.6.5

### v1.6.4
- 移除顶栏「更多操作（`...`）」菜单中重复的「新建默认设置」按钮，仅保留在「+ 新建任务」下拉菜单中
- 同步三端统一版本号至 v1.6.4

### v1.6.3
- 精简「+ 新建任务」下拉菜单中的「新建默认设置」按钮，移除按钮下方展示的配置明细
- 同步三端统一版本号至 v1.6.3

### v1.6.2
- 精简任务看板顶栏为极简单行布局并移除重复视图入口
- 同步三端统一版本号至 v1.6.2

### v1.6.1
- 同步三端统一版本号至 v1.6.1（配合 Orca Tasks 补齐插件封面并上架 Orca 官方社区插件目录）

### v1.6.0
- 新增右下角更新推送浮卡，支持一键更新与「忽略此版本」持久化记录
- 同步三端统一版本至 v1.6.0 并更新交互原型

### v1.5.0
- 连接 Antigravity 客户端后，任务改为在客户端会话里执行并支持整页跳转至左侧对应会话，旧命令行会话打开或继续时自动迁移并保留记录
- 后台支持脱离宿主进程组独立保活与高频会话归档重试，归档与恢复时实时透出会话暂忙状态提示并打破页面与后台缓存
- 任务卡片和「等你处理」恢复显示任务编号，项目筛选合并进筛选弹窗，「执行任务」按钮统一为白色样式，修复窄窗口新建按钮裁切与列表视图操作列重叠问题

### v1.4.0
- 恢复看板内嵌会话弹窗并保留终端打开备用入口，补充客户端会话交互原型页
- 归档任务时通过看板自启的 agy 会话服务同步归档会话，失败时支持后台自动重试
- 看板任务卡片隐藏任务编号并始终显示项目名，修复系统代理下 HTTPS 请求绕过隧道直连导致超时的问题

### v1.3.0
- 「提示词建单」支持在所选项目直接创建会话，按需求、截图和默认状态建单。新会话通过 agy 接收原生图片附件，可在看板答复授权或提问。首轮结束并释放会话锁后，自动在终端打开同一会话。
- 编辑与预览共用「创建会话执行」入口，提交期间防止重复点击，发送失败保留草稿。

### v1.2.0
- 新增按已有 agy 会话（`sessionId` / `conversationId`）无打扰绑定建单与持续追踪能力
- 同步优化默认设置按钮焦点恢复与交互原型 HTML、最新界面预览截图

### v1.1.1

**问题修复**
- 自动更新请求支持自动识别 Windows / macOS 系统代理与 `HTTPS_PROXY` / `HTTP_PROXY` 环境变量，并支持代理失败时自动直连回退，修复开启系统代理时检查更新提示无法连接 GitHub 的问题。
- 优化跨域重定向处理与异常日志细节，连接结束后立即释放底层套接字。

### v1.1.0

**新增功能**
- 支持每 2 小时后台静默自动检查更新（首次打开延迟 10 秒检测，失败 10 分钟后自动重试），采用条件请求与本地缓存减少流量。
- 支持顶栏下拉按钮蓝点、下拉菜单「有新版本」提示与关于页详情三级轻量提醒。
- 支持一键下载官方发行包、校验 SHA-256 完整性并执行运行中热更新（失败自动回滚保留原版本），兼容原有源码安装用户且完整保留 `~/.agy-tasks` 任务数据与配置。
- 新增三端统一版本一致性校验脚本、发行包打包流程与 GitHub Releases 自动发布流水线。

**界面优化**
- 重新设计「关于任务看板」弹窗，采用浅色/深色自适应山湖插画、简洁布局与独立更新操作按钮。
- 移除版本号复制按钮，保留「问题与建议」本地编辑、预览、复制与 GitHub Issue 预填流程，并保留网页版主题切换入口。

### main 最新改动（v1.0.0 之后）

- **顶栏与菜单重构**：顶栏右侧原「更多（`...`）」按钮升级为直达的 **「归档」** 按钮；「从看板移除项目」迁移至项目筛选下拉底部；网页版外观切换（跟随系统 / 浅色 / 深色）迁移至标题下拉菜单底部。

### v1.0.0

**核心发布**
- **双端看板与单实例后台**：交付 Antigravity 客户端（整页 + 侧边面板）与 `agy` 命令行 `/agy-tasks` 本地安全网页双端体验，内置 4 种视图、MCP 自然语言建单、单实例管道通信、自动接管、常驻服务模式与终端互斥锁。
- **零门槛选项目与 Gemini 专属体验**：新建任务直接汇聚客户端项目、最近 `agy` 目录与磁盘文件夹浏览器；模型聚焦保留 Gemini 系列并展示图标，支持动态推理强度、4 档权限与两列紧凑布局。
- **热升级与后台切换**：支持 Windows 客户端运行期间无中断热升级插件，升级后空闲自动优雅替换旧版本后台进程；插件图标更新为浅色风格，收敛表单控件聚焦样式。
- **关于页与 GitHub 反馈闭环**：标题菜单集成关于页、三分类 GitHub Issue 反馈草稿（超长自动预览与一键复制）与仓库入口，确立源码可见许可条款。

---

## 同系列插件

- **[Agy Tasks](https://github.com/dadadedahuamao/agy-tasks)**：面向 Antigravity 客户端与 `agy` 命令行的双端任务看板（当前项目）
- **[Orca Tasks](https://github.com/dadadedahuamao/orca-tasks)**：面向 Orca 桌面端的跨项目任务看板
- **[Codex Tasks](https://github.com/dadadedahuamao/codex-tasks)**：面向 OpenAI Codex 桌面端的 MCP App 与本地 Web 任务看板
- **[Orca Bot Groups](https://github.com/dadadedahuamao/orca-bot-groups)**：面向 Windows 版 Orca 的侧边栏 Bot 分组插件

---

## 许可协议与链接

- **许可协议**：本项目采用 **All Rights Reserved（保留所有权利 / 源码可见）** 协议，非开源软件，详见 [LICENSE](LICENSE)。
  - **允许**：个人非商业目的查看源码，以及按原样下载、安装和使用官方未修改版本。
  - **禁止**：未经作者事先书面授权，禁止任何形式的修改、二次开发、衍生作品制作、再分发及商业使用。
- **问题反馈**：[GitHub Issues](https://github.com/dadadedahuamao/agy-tasks/issues)（也可在插件顶栏「任务看板 ⌄ -> 问题与建议」直接预填提交）
