# 从 Codex 终端回复打开本地 DMG

讨论稿，依据 2026-11-22 的用户截图修订。用户在 macOS 的 Orca 终端里点击 Codex 回复中的「打开下载的 DMG」，希望由系统打开已下载的磁盘映像。右侧出现以 .dmg 结尾的标签，内容为「Could not open file: Not a UTF-8 text file: invalid utf-8 sequence of 1 bytes from index 0」。用户发来的 PNG 是这次操作的截图；原始磁盘映像的完整路径没有显示。

## 根因和版本

本机安装了 Orca 1.4.245-local 和 Codex CLI 0.171.0。Codex 0.171.0 也是核对时的上游稳定版。源码和本机 Codex 二进制中的两段错误文案都与截图一致。

1. Codex 把 Markdown 中指向文件的描述性链接渲染为内部文档链接，实际路径保存在该链接对象里。截图中「打开下载的 DMG」这段可见文字不含路径。[Markdown 链接生成](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/markdown_render.rs#L2436-L2459)
2. 点击后，Codex 在自己的文档侧栏处理 OpenSidebarDocument。读取器获取文件字节后尝试 UTF-8 解码，二进制 DMG 触发截图中的错误。这个侧栏和聊天共用右侧区域。[点击分派](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/app/owned_transcript.rs#L1493-L1502) · [读取器](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/app_server_session/fs.rs#L74-L95) · [错误视图](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/app/sidebar_document.rs#L267)
3. 对这类 Document 链接，Codex 的 terminal_destination() 返回 None。终端宿主没有从该标签得到包含路径的 OSC 8 超链接，无法单凭标签文字选中正确的文件。普通网页链接使用另一条分派路径。[终端与内部链接的区别](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/tui/src/terminal_hyperlinks.rs#L238-L272)
4. Orca v1.4.269 给自己的二进制编辑器增加了「用默认应用打开」。截图中的点击不会进入这个编辑器。即使另行走 Orca 的文件菜单，桌面 shell 对普通二进制 DMG 的实际操作也是在 Finder 中定位文件；合并版本的分类函数已验证这一点。[编辑器按钮](../../../src/renderer/src/components/editor/document-media/BinaryFileDefaultAppButton.tsx) · [桌面 shell](../../../src/main/ipc/shell/shell.ts) · [文件分类](../../../src/main/ipc/shell/launchable-file-type.ts)

## 建议方案

优先在持有真实链接路径的 Codex TUI 处理。用户点击本机 DMG 时，建议在原链接位置或侧栏提供「用系统打开磁盘映像」和「在 Finder 中显示」。一次明确的系统打开操作交给 macOS，并让用户留在当前对话。源码和其他可预览文本继续支持侧栏及行号定位。界面应区分打开成功、仅定位到 Finder、用户取消和打开失败。

实施需要变更 Codex，或者由 Codex 向 Orca 提供带有文件路径和来源主机的显式交接。本轮 Orca 分支只记录设计。若范围只允许修改 Orca，可对终端中已经显示的绝对路径或已经提供文件目标的超链接改善菜单；这个范围不能完整解决截图中的纯文字链接。当前可行的替代操作是让 Codex 输出磁盘映像的完整路径，再从 Finder 打开。

## 实施与验收

1. 在隔离的 macOS 测试环境中打开 Codex TUI，用描述性 Markdown 链接指向一个无害的本地测试磁盘映像。以「原回复可继续使用、点击后没有 UTF-8 错误、系统收到正确磁盘映像」作为端到端验收条件。
2. 在 Codex 的文档打开分派处区分文本预览和本地磁盘映像交接。在读取整份文件之前确认目标类型和所有者，使用平台文件打开接口。只由用户明确的交互发起该操作。文件不存在、失去访问权、路径误标或系统拒绝时，保留原对话并显示原因。镜像内应用的启动和安装留给用户操作。
3. 远程 Codex / SSH 的路径属于远端。提供可用的下载或路径操作，由用户选择本地落点。其他平台沿用可用能力。保留现有对符号链接、可执行程序和脚本的处理。
4. 回归样例覆盖中文和空格文件名、大体积 DMG、仓库外的本地下载目录、文件夹工作区、远端同名路径、带行号的源码、网页下载链接。用测试替身断言系统打开、Finder 定位和失败三个不同结果，最后在隔离环境确认磁盘映像确实由系统接手。
