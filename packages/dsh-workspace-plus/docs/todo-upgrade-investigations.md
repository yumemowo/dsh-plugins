# dsh 0.3.0 升级后续待办调查

本文记录在 dsh 0.3.0 升级需求确认时，**明确不在本轮升级中实现**、需要后续做功能调查并确认实际差异后再决定是否迭代的事项。它不是当前实现规格，不代表本包已经具备或承诺提供这些能力。

## 工作区选择器搜索框增强（官方 0.3）

**现状**：本包 header 的工作区聚焦选择器有「最近使用 / 置顶 / 全部」三区和本地名称搜索，但没有官方 0.3 工作区选择器菜单里那套增强搜索框。

**官方行为**：

- 工作区至少 2 个时显示搜索框
- 匹配名称与路径；模糊匹配，忽略大小写、全半角与变音符
- 支持 Enter 与 Escape 键
- 结果最多显示 6 行
- 同名工作区用最短路径后缀区分

**后续待确认**：

- 核对本包现有关键词匹配与本包自有选择器（`picker.ts` / `WorkspacePickerMenu.tsx`）同官方 `WorkspacePicker` 的实际差异
- 是否复用官方语言包里的 `picker.search` / `picker.noResults` / `picker.loading` 等键
- 键盘交互与同名后缀是否需要接入本包选择器，或仅调整匹配与展示

## 官方快捷键接线

**现状**：本包的搜索与添加工作区用自有入口（`SearchControl` / `AddWorkspaceControl`），没有消费官方 `shortcuts` 的 `session.search`（Mod+K）、`workspace.add`（Mod+O）等命令状态。官方快捷键命令仍然由官方插件注册，但触发后本包自有 UI 当前不响应。

**后续待确认**：

- 核对官方 0.3 `ui-workspace` 的 `workspaceShortcuts` 与 `shortcuts` 状态协议
- 决定是本包接入/接管这些命令入口，还是仅记录不接入的差异
- 验证 `session.new` / `session.fork` / `session.archive` / `session.toggleRead` 等经官方服务与注册表触发时在本包界面上的实际表现

## 上下文菜单 opener API

**现状**：官方 0.3 `ContextMenus` 提供 `open(target, point, { opener })` 与可订阅的 `opener` 源。本包菜单面板自绘，只使用 `contextMenus.resolve(target)` 获取条目来源，不调用 `ContextMenus.open`，行操作区可见性与悬浮卡片抑制由本包自己的开合状态（`menuOpen` / `contextMenu.open`）管理。

**后续待确认**：

- 核对官方通过 `opener` 让行操作区在菜单打开期间保持可见、并抑制该行悬浮卡片的交互细节，与本包自有实现的差异
- 若后续需要完全对齐，优先考虑直接使用官方 API；若仍保持自行管理，则在本文与相关设计文档中保留差异记录

## 说明

归档筛选、视图选项里的排序 `orderBy`、搜索里的 Host 内容检索是**明确不做**的项目，单列在 [README](../README.md#已知限制)，不属于本待办文档的调查范围。Schedule 告警标记仍保留在原始清单中，当前行级插槽已有通用渲染能力，后续如需确认再单独核对。
