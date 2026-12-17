# 与官方实现的复用关系

`dsh-workspace-plus` 接替并复用官方侧边栏：插槽接替的规则、官方已有的洞 / 原语 / 语言包怎么借用，以及为什么不能只做增量扩展。README 只讲插件是什么、怎么用，设计论证与对齐依据在这里。

## 版本下限

本包要求 dsh **`0.3.0-rc.2`** 及以上，且不保留对更早 dsh 版本的兼容分支。这条下限由 0.3 的几处硬性变化顶住：

| 依赖 | 0.3 的变化 | 缺了会怎样 |
| --- | --- | --- |
| `@deepseek-ai/dsh-client-ui-session-status` 包 | 会话状态快照与 `useSessionStatus` 从 `ui-session` 迁出 | 更早的宿主没有这个包，状态类型与 hook 都不在 |
| `Menu` 原语的 `anchorPoint` / CSS 锚点 | 移除了 `getAnchorRect`，子菜单箭头由原语按 `submenu` 自绘 | 更早的宿主不认识 `anchorPoint` |
| 客户端模块的 `/client` 子路径 | primitives / slots 等客户端包统一从 `/client` 导出，包根为 Host-only stub | 更早的宿主没有这条导出 |
| React 19 与 cordis `~4.2.0` | 客户端类型为 `RefObject<T | null>`，`useRef` 必须传参 | 旧类型环境无法通过 `tsc` |

本包因此同步声明 `~4.2.0` 的 cordis 与 `^0.3.0-rc.2` 的 dsh peer：在 0.3.0-rc.2 的包集上跑 `tsc` 是零错误。

**这些官方动作只从注册表来。** 早先的实现在注册表缺席时会自己拼一份官方操作块，那条路径已随下限一起删除：既然宿主装了 `ui-workspace` 就必然有 `contextMenus`，留着它只会让「官方那几项由谁供」有两个答案。

**因此 `uiWorkspace` 与 `contextMenus` 都写进插件的 `inject`**（见 `src/client/index.ts`），与官方 `ui-workspace` 自己的声明一致：区域没有它们就没有可转调的导航与菜单来源，声明之后 cordis 保证 `apply` 跑起来时它们在场，代码各处因此不必再留「它们可能缺席」的分支。

## 它替换了什么

侧边栏 shell（`dsh-client-ui-sidebar`）把工作区浏览区域声明为插槽 `sidebar.workspaces`，官方由 `dsh-client-ui-workspace` 填充。本包接替这个区域。

`sidebar.workspaces` 是 **single** 类型的插槽，规则是：

- 同一优先级重复注册会抛错；
- **优先级数值更低者渲染**。

官方用默认优先级 `0`，因此本包以 **`priority: -1`** 注册成为渲染者，无需禁用官方那一行。官方组件仍留在注册表中，只是不再渲染。

这条「官方注册仍在」不是无关紧要的实现细节，而是**添加工作区能复用它目录选择交互的原因**：官方那条注册声明了子插槽 `sidebar.workspaces.directoryFlow`，注册既然还在，洞的声明与注册进洞的占用者就都还在（见本文「目录选择器」一节）。

**只影响这一个区域。** logo（`sidebar.brand.*`）、面板列表（`sidebar.panellist`）、设置与底部操作（`sidebar.settings` / `sidebar.footer.action`）都是并列的兄弟插槽，不受影响。`conversation.hero.workspace`（新会话页的工作区选择器）也仍由官方组件负责。

## 为什么不能只做增量扩展

官方组件**没有**暴露会话行级别的插槽，因此无法在它内部追加分组。唯一的做法是接替整个区域。

## 目录选择器：复用官方的洞，而不是重开一个

`ui-workspace` 声明了子插槽 `sidebar.workspaces.directoryFlow`，目录选择器插件（`directory-picker-browse` / `-native`）注册到那里。**一个插槽只能有一个声明者**：本包再声明同名子插槽会直接抛错（已实测验证）。

但「不能重复声明」不等于「用不了」。**本包接替父插槽并不会清掉官方那条注册**：官方组件仍留在 ledger 里，它声明子插槽的那条 `children` 表因此仍然有效，洞的声明、以及注册进洞的目录选择器占用者，都原样还在（已用真实 `SlotCore` 实测：`spec()` 仍为已声明、`entriesOfSlot()` 仍返回占用者）。

于是新增工作区走**借用**而非重建：

| 环节 | 来源 |
| --- | --- |
| 入口按钮 | 本包自绘，几何与图标对齐官方 header（`IconProjectAddOutlineRegular`） |
| picking 交互 | 官方洞的占用者整段渲染（native 的 OS 选择器 / browse 的应用内对话框） |
| 采纳 | 官方工作区控制器 `ctx.workspaces.create({ path })` |
| 采纳成功后 | 官方 `ctx.uiWorkspace.startSession(workspaceId)`，与官方 `onPick` 一致 |

占用者的 inject 面（native 的 `pick`、browse 的 `listDirectory` / `createDirectory` / `t`）由本包按渲染器传播插槽 inject 的同一套做法，随 props 交给它，并按占用者注册项身份缓存——占用者因此不需要知道自己被谁渲染。

**入口只在洞被占用时渲染**：宿主没装目录选择器插件时洞是空的，按钮随之消失，不留点不动的死按钮（与官方 `directoryFlowAvailable` 的守卫同一语义）。这条占用事实是可订阅的（`hooks.directoryFlow` → `useDirectoryFlow`），因此目录选择器插件晚于本包加载时按钮照样会出现。

## 行级子插槽：借官方声明的那几格，自己渲染占用者

官方 `ui-workspace` 注册 `sidebar.workspaces` 时一并声明了几个行级子插槽：

| 子插槽 | 位置 | 声明方 |
| --- | --- | --- |
| `sidebar.session.row.leading` | 行首状态位那一格，只在行自身的主状态是空闲时交给它 | rc5、alpha |
| `sidebar.session.row.hover` | 悬停卡片里时间与状态之间那一段 | rc5、alpha |
| `sidebar.workspaces.session.row.action` | 行尾 `...` 之后的悬停按钮 | rc5、alpha |
| `sidebar.session.row.trailing` | 行尾时间与图钉之间的图标位 | 只有 alpha |

最后一行在本仓库钉的 rc5 上**没有声明**，往它注册会抛 `slot "..." is not declared`；本包照样把它列进 `ROW_SLOTS` 并渲染，宿主换到 alpha 时那一格自然就活了。

它们正是 Schedule 告警标记、子代理面板等插件落地的位置。本包接替父插槽后官方那条注册仍在 ledger 里，**声明因此仍然有效**——但它不再渲染，那几格上的占用者也就无处可去。

本包**不能自己声明**它们：一个插槽只能有一个声明者，官方那条还在，重复声明直接抛错（`test/slotDeclaration.test.ts` 钉住这条）。而 `renderSlot` 只授权给自己 `children` 表里声明过的键，本包这张表是空的。

于是走与 `directoryFlow.ts` 同一条路：从 ledger 的条目表里取出占用者，按渲染器传播 props 的同一套做法自己渲染（见 `src/client/rowSlots.ts`）。

| 环节 | 做法 |
| --- | --- |
| 取占用者 | `slots.entriesOfSlot(key)`，渲染期读，因此晚于本包加载的插件也认得 |
| inject 面 | 按注册时那个稳定函数缓存整个注册生命周期，与渲染器一致 |
| `hooks` 隔间 | **绑成 `use<Name>` 选择器**，不把源本身传出去（见下） |
| `keyedHooks` 隔间 | 绑成按键选择器，三种调用形态都认 |
| `t` 座位 | 占用者声明了 `locale` 时按命名空间 bind，绑定结果在调用时才读当前语言 |
| 全局标准 hook | 区域把 props 上所有 `use*` 整体转交，不列名单 |
| owner | 只交 `{ sessionId }`，与官方那四个子的 owner 同形 |
| 崩溃隔离 | 每个占用者各包一层，抛错只换掉它自己那一格 |

### 三件必须照渲染器做、少一件就崩的事

这几条都踩过，症状统一是 `slot entry crashed in '<插槽名>': TypeError ... is not a function`——错误里那个插槽名是**最近一层**官方 boundary 的名字（对照模式下就是 `sidebar.right.pane.tab`），不是真正出事的子插槽，因此看名字会找错地方。

**一、`hooks` 隔间里的东西不是源，是绑好的选择器。** 渲染器把 `inject().hooks` 的每一项按 `use<Name>` 换成选择器再交给组件（`bindInjectSources`）。占用者的代码是 `useCatalog(selector)` 这种形态：把源原样传过去，它拿到的对象不可调用，当场抛 `is not a function`。Schedule 的告警标记正是这么崩的。

**二、全局标准 hook 有十几个，且随宿主新增。** `useSessions` / `useSessionStatus` / `useSessionAccess` / `useSessionRetainInfo` / `useWorkspaceAccess` / `useRemoteAccess` / `useContextMenu` / `usePanelInfo` / `useResource` / `useConversation` / `useInput` … 官方行内那两枚按钮（归档、置顶）都先用 `useSessionAccess` 问一次再决定渲不渲染。**因此区域按命名约定整体转交**：props 里所有 `use` 开头的都过去。名单式转发漏一个就崩一条插槽，而漏掉的那个在 `tsc` 里完全看不见。

**三、每个占用者要各包一层崩溃隔离。** 渲染器给每个注册项一个 `SlotErrorBoundary`，抛错只把那格换成空占位。没有这层时一个第三方占用者写坏会顺着 React 树往上冒，一路冒到最近一层官方 boundary——也就是开头那条日志里的 `sidebar.right.pane.tab`，表现成「整个区域没了」。

### 行尾按钮位上本包要排掉的那一枚

官方自己往 `sidebar.workspaces.session.row.action` 注册了两枚行内按钮（`id: archive` 与 `id: pin`）。本包的行尾也已经有一枚图钉，两枚同形同义的按钮并排站着，点哪个都是同一次切换。

**这两枚只排得掉、接不过来。** 官方那枚只看官方自己的置顶集合与对端权限，它不知道本包的 `pinnedLimit`（见 `config.ts`）：本包把自己的那枚置为禁用态时，官方那枚照常可点，上限就形同虚设。因此这里不是「两枚留一枚」，而是**排掉官方那条注册，由本包那枚接替**：

- `renderRowSlot` 收一个 `omit` 参数，命中的注册 id 不渲染；
- 会话行的行尾按钮位按 `OFFICIAL_PIN_SLOT_ID`（`'pin'`）排掉它，同格其余占用者照旧渲染；
- 没有置顶入口的行（新建中的空白会话）不排，那一格原样交给占用者。

`archive` 那一枚不排：本包没有自己的归档按钮，它也就没有第二份语义要守。

与之配套的两条布局取值：槽位展开宽度取**自然宽**（`width: auto`）而不是一个图标列宽——这一格里排着不止一枚按钮，写死 16px 会把它们压在一格里、还会被 `overflow: hidden` 裁掉一半；占用者的包裹层用 `display: contents` 摘出流，两枚按钮因此都是槽的直接 flex 子项，间距由 `gap` 决定而不是由空白字符决定（`gap` 取官方 `.rowActions` 的 13px，那两枚按钮各带 -4px 外边距，实际间距 5px）。

一处与真渲染器的差距仍在：占用者自己再调 `renderSlot` 会抛错（它没有声明权），这类占用者只能由官方组件渲染。

## 行菜单：借官方的注册表，面板仍由本包渲染

官方 `ui-context-menu` 提供 `ctx.contextMenus`：任何插件按目标种类注册一批动作，由它合并成一份弹出面板。官方 `ui-workspace` 自己的会话那五项与工作区那两项都是注册进去的，第三方插件的追加项走的也是同一条路。

**目标种类是两条独立的线**，注册表按 `target.kind` 过滤 provider，因此两类行各解析自己那一类：

| 行 | `target.kind` | 官方注册了什么 | 本包排掉哪几项 | 本包接管执行哪几项 |
| --- | --- | --- | --- | --- |
| 会话行 | `session` | 置顶 / 重命名 / 分叉 / 归档 / 复制 Session ID（order 100–450） | 置顶（`OFFICIAL_PIN_MENU_ID`） | 分叉（`OFFICIAL_FORK_MENU_ID`，仅在 `forkFollowsSourceGroup` 打开时） |
| 工作区行 | `workspace` | 重命名（order 100）/ 删除（order 300） | 重命名、删除（`WORKSPACE_MENU_OFFICIAL_IDS`） | — |

被排掉的三处都是「官方那一份背后有本包实现不了的约束」：会话置顶要守 `pinnedLimit`，工作区改名与删除要接本包自己的对话框（官方那两项只是往它自己的请求源写一次，而执行者随区域一起被本包接替掉了）。它们由本包在注册表那段之前或之后自己给，其余条目一律原样转交。

**分叉那一项是接管而不是排掉，而且默认不接管**：官方给的位置、文案与字形都对，缺的只是子会话 id——它的 `run` 直接调 `uiWorkspace.forkSession(id)`，回调不落地。开关打开时本包按投影后的 id 把它拦下来，改走自己那次带 `onCreated` 的调用（见[界面细节](ui-details.md#分叉出的会话落在源会话的分组里)），因此它仍在原位、仍由注册表供条目，执行却落在本包；开关关着时它与其他官方条目一样交回注册表。默认关的原因是这一接管只覆盖本包这一个入口，同一动作在官方侧边栏、聊天面板、快捷键下仍是宿主的落位行为。

本包自己实现的那几条（会话行的置顶与归组项、工作区行的新建分组与两层归类项）与注册表那段拼成一份菜单。**会话行只有置顶与归组项来自本包**，其余四项仍从注册表取条目。

本包接替了工作区浏览区域，菜单面板仍由本包渲染（外观与行几何要对齐自己的行），因此只借它的**条目来源**：

| 环节 | 做法 |
| --- | --- |
| 取服务 | `ctx.get('contextMenus')`，在渲染期解析（服务本身由 `inject` 保证在场，见前面「版本下限」一节） |
| 解析一次菜单 | 打开面板时 `resolve({ kind, value })`，订阅它发布的变化（插件可能异步准备条目） |
| 渲染 | 条目换成官方 `Menu` 原语认识的行，图标按 `contextMenu.icon` 那个 keyed 插槽的键取 |
| 选中 | 注册表那段交回给这次解析执行，本包自有的置顶项与归组项落到自己的分派 |
| 释放 | 关闭面板时 `dispose()`，行卸载时一并释放 |
| 右键入口 | 判据是「这一行能不能有菜单」而不是「眼下有没有条目」：条目要等解析才有，照后者判会让**第一次右键落空**，浏览器弹出自己的菜单 |
| 行内入口 | 与右键同一个入口：`...` 按钮打开时也要先解析一次，否则那份面板里永远只有本包自有的条目 |

排布是「本包的置顶项 → 注册表那段 → 分隔线 → 本包的归组项」。置顶项排在注册表之前，因为官方把置顶放在它那一组的最前（`order: 100`），本包接替那一项时位置要对上。

### 为什么行操作区与悬浮卡片仍用本包的开合状态

官方 `ctx.contextMenus.opener` 是一个只读的 `ObservableSnapshot<string | null>`，只在官方共享弹出面板被打开时写入：`contextMenus.open(target, point, { opener })`、`contextMenu.button` 工厂与 `getTriggerProps(..., opener)` 三条路径都走 `open`，关闭面板时清回 `null`。`contextMenus.resolve(target)` 不触碰这个源，本包也没有写入它的入口。

本包的行内 `...` 菜单与行右键菜单都自己渲染 `Menu` 面板，只从注册表取条目来源，不调用 `ContextMenus.open`。接入官方 `opener` 需要改为打开官方共享弹出面板，那是一次面板替换：同一目标在两种入口下会得到同一批条目，而右键菜单比 `...` 菜单多一项「新建会话」；行内子菜单与分组行两类容器也没有对应的官方目标种类。因此本包保留行自己的开合状态（`menuOpen` / `contextMenu.open`），据此计算 `panelOpen`、驱动行操作区的 `aria-expanded` 与悬浮卡片 `disabled`。

### 工作区行那两项为什么由本包实现

官方 `workspace.rename` / `workspace.delete` 的 `run` 并不直接执行，它只是往 `workspaceActionRequest` 这个源里写一次请求：

```
run: () => requestWorkspaceAction(workspaceId, displayTitle, 'rename')
```

真正读那份请求的是 `WorkspaceDialogs`，它渲染在官方 `WorkspaceBrowser` 内部。本包接替了 `sidebar.workspaces`，那个组件因此不再渲染——**请求写进去没人读，点下去没有反应**。

会话那五项没有这个问题：它们的 `run` 落在官方注册进 `shell.overlay` 的 `SessionRenameDialog` / `SessionArchiveConfirmDialog`，而本包不动那个插槽，对话框照旧由宿主渲染。

因此工作区行的做法是：注册表交来的那两条按 id 排掉（见 `WORKSPACE_MENU_OFFICIAL_IDS`），换成本包自己的实现；**其余条目一律交给注册表执行**——第三方插件注册进 `workspace` 的项本包自己做不出来，只能这样出现。

### 排掉哪一条要按投影后的 id 写

注册表 `resolve` 交出的条目 id 不是动作自己的 id，而是 `<提供者 id>/<动作 id>`：

```js
const id = `${encodeURIComponent(action.provider.id)}/${encodeURIComponent(action.id)}`
```

官方那两条的提供者是 `workspace.rename` / `workspace.delete`，动作 id 是 `rename` / `delete`，投影后因此是 `workspace.rename/rename` 与 `workspace.delete/delete`。**按裸 id 排一条都匹配不上**，同一件事就会在菜单里出现两次（官方那条点了没反应、本包那条正常）。

同一个目标上还有别的提供者，它们不可省：官方生态里 `open-in-app` 注册了 `open-in-app.workspace`（`order: 200`），交出的就是「在文件夹显示」那一条，按 `path` 去 stat 目录再唤起文件管理器。因此目标必须带 `path`，缺了它会静默退化成一个禁用项。

这一点由类型来守：目标的全部字段取自官方 `ContextMenuTargetMap`（本包不自带一份），官方那条 `workspace` 声明把 `path` 定成必填，少给一个字段 tsc 就报 `Property 'path' is missing`。因此 `ui-context-menu` 是本包的依赖（`devDependencies`，只取类型），但不是 `peerDependencies`——官方 70 个客户端包里 69 个都只声明 cordis 一个 peer，靠 `dsh.client.inject` 表达加载顺序，本包跟随这个做法。

官方 `ui-workspace` 把 `contextMenus` 声明为必需注入，因此装了它的宿主必然有这个服务；万一不在场，本包只留自己的那几条，不留点不动的死按钮。

## 复用官方原子组件

按官方 [Web UI 样式参考](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/web-styling.zh.md) 「重新设计控件样式之前先复用控件」的要求，本包不再自绘这些控件：

| 位置 | 用的官方原语 |
| --- | --- |
| 建组 / 改名 / 工作区重命名 / 会话重命名 | `Modal` + `Input` + `Button`（`outline` / `primary`） |
| 删除分组 / 删除工作区 | `Modal` + `Button`（`outline`，确认按钮着错误色） |
| 添加工作区失败 | `Modal` + `Button`（同上，文案取官方 `folderError.*`） |
| 文件夹、三角、省略号 | `IconFolderCloseRegular` / `IconFolderOpenRegular` / `IconTriangleRightFillRegular` / `IconEllipsisOutlineRegular` |
| 行内新建会话、新建分组、改名、删除 | `IconNewChatOutlineRegular` / `IconPlusOutlineRegular` / `IconEditOutlineRegular` / `IconTrashOutlineRegular` |
| 会话菜单与行右键菜单的「新建会话」项 | `IconNewChatOutlineRegular`（与行内那枚按钮同字形） |
| 置顶按钮两态 | `IconPinOutlineRegular` / `IconPinFillRegular`（原语在这一版新增了图钉，本包不再自绘） |
| header 的添加工作区 / 搜索 / 视图选项 | `IconProjectAddOutlineRegular` / `IconSearchOutlineRegular` / `IconSlidersTwoOutlineRegular`（与官方 header 同字形）；搜索框的清除按钮用 `IconCloseFillRegular` |
| header 的新建工作区分组、菜单里的工作区分组项 | **本包自绘** `IconVirtualWorkspace16`（见 [自绘图标](custom-icons.md)） |
| 会话菜单的分叉 / 归档项 | `IconBranchOutlineRegular` / `IconArchiveOutlineRegular`（与官方会话菜单同字形） |
| 三处「复制 ID」项与失败提示 | `IconCopyOutlineRegular` / `IconWarningOutlineRegular`（与官方会话菜单的「复制 Session ID」、官方失败类提示同字形） |
| 复制与它的结果提示 | `writeClipboard` / `Toast`（官方会话菜单复制 Session ID 用的同一对；提示的 `tone: "success"` 也照它的取值） |
| 复制结果的状态 | `createSnapshotStore`（官方 `ui-workspace` 存 `rowToast` 的同一原语：源建在 React 之外，只有一个宿主订阅它） |
| 子菜单父项的行尾箭头 | 官方 `Menu` 原语按非空 `submenu` 自己画，本包条目只给裸文案（见[界面细节](ui-details.md#工作区分组)） |
| 窄栏展开入口 | `IconPanelLeftOutlineRegular`（与官方侧栏折叠按钮同一字形） |
| 会话状态点 | `StateDot`（运行态画追光方阵，其余画圆点；颜色由原语的主题规则给出） |
| 视图选项面板里的嵌套开关 | `IconWorkspaceTreeOutlineRegular`（官方「按工作区树分组」那一项的字形） |
| 视图选项面板里的两条展示方式 | `IconFolderCloseRegular` / `IconFlatListOutlineRegular`（官方「按工作区」与「单列表」同字形）；选中标记用 `IconCheckOutlineRegular` |
| 视图选项面板尾部的「恢复默认置顶顺序」 | `IconRefreshOutlineRegular`（官方重置类动作共用的字形）；措辞参照官方「恢复默认」一族的动词，不照抄「手动排序」——那是排序方式的一个取值，不是回到默认序的动作 |
| 展示方式 / 指示器 / 三层折叠态的状态与持久化 | `defineStore`（`@deepseek-ai/dsh-client-store`，与官方 `groupBy` 同一引擎；组件读 `useStore`、写 `actions`） |
| 行尾相对时间 | `relativeTime`（官方 `timeLabel` 用的同一个分桶函数，文案走官方语言包） |
| 「添加工作区」入口提示 | `Tooltip`（与官方 header 同一 `delayMs` 与展开方向） |
| 行内 `...` 菜单与行右键菜单 | `Menu`（右键那份用 `anchorPoint` 定位，见[界面细节](ui-details.md#行右键菜单)） |
| 工作区行与会话行的悬停详情 | `HoverCard`（外框、浮出时机与复制反馈都由原语拥有，本包只组装正文） |

原语的样式属于 ui-theme / ui-primitives：本包不为它们写颜色、阈值或高亮，只在各组件的 `.module.css` 里保留自己的布局约定。唯一的例外是悬停卡片正文那三档文字色（`.hover*`）：卡片底色由原语写死为深色，随主题翻转的色阶在上面读不出来，只能照官方 `ui-workspace` 的取值为卡片单独定色。

一处官方原语的缺陷需要本包兜住：

- **官方 `Menu` 的二级面板会透出后面的内容。** `.submenu` 与一级面板 `.list` 共用一条规则，底色是带 alpha 的 `--dsw-specific-menu`，靠自身的 `backdrop-filter` 把内容糊开。但它在 DOM 上是 `.list` 的后代，而 `.list` 自己也有 `backdrop-filter`——按规范那会形成一个 backdrop root，后代只能采样这个 root 内部的内容；二级面板被放在父层盒子之外（`left: calc(100% + 9px)`），那片区域在 root 里是空的，模糊因此退化成无操作，只剩半透明底色。官方没有任何插件用过 `submenu`（只有 primitives 自己定义），所以这条路径从未被验证过。本包是唯一使用者，于是由本包兜住：给二级面板换不透明底色并撤掉那条失效的模糊，作用域挂 `listClassName` 传进来的 `.menuList`，不碰官方与其他插件的菜单（见 [布局与样式对齐](layout-and-styling.md)）。

三处刻意的取舍：

- **工作区分组的图标是自绘的。**「优先复用官方原语」指的是优先复用**接口与控件**，不是说字形只能用现成的那几个。0.1.7-rc.1 的 primitives 导出表里没有任何「分组 / 容器 / 堆叠」类字形，也没有虚线的文件夹，而工作区分组既需要一个「新建」入口、又需要与旁边的实线文件夹（它代表**工作区本身**）区分开。因此按官方规范自绘一个，视觉上与它们同族（见 [自绘图标](custom-icons.md)）。同一版新增了图钉，置顶按钮因此从自绘换成官方字形。
- **删除分组用普通 `Modal`，不用 `RiskConfirmation`。** 后者自带警告图标与「须勾选确认」的复选框，而删除分组只解散分组、不动会话本身，达不到那个破坏级别。危险语义改由确认按钮的错误色承载（`.dangerAction` 设 `--dsw-alias-state-error-primary`）——这与官方 `ui-workspace` 的删除按钮是同一做法：`Button` 没有 `danger` variant，改色就靠传 `className`。
- **行内 16px 图标按钮保留自绘。** 官方 `ui-workspace` 的行内按钮也是它自己的 CSS Module（16px 命中区、4px 圆角、悬停提亮文字色），primitives 没有等价的 16px 行内按钮；换成 primitives 的 `Button`（28px 高、带悬停底色）会让行外观明显偏离官方。因此几何保留同一份 16px 约定，图标取原语。
- **展示方式用本包自有文案。** 官方那组是「分组方式 / 按工作区 / 按工作区树 / 单列表」，语义是官方自己那三种排布；本包只有两种，取值也不同（`workspace` / `flat`），照抄官方键名会让两边对不上号。因此另起 `viewMode.label` / `viewMode.workspace` / `viewMode.flat`，中文取「展示方式 / 按工作区 / 平铺」。字形仍取官方同款（`IconFolderCloseRegular` / `IconFlatListOutlineRegular`），外观上读得出与官方那组是同一族；官方第三项「按工作区树」的 `IconWorkspaceTreeOutlineRegular` 则由本包的子工作区嵌套开关借用，见[自绘图标](custom-icons.md)。

primitives 的值导入集中在 `src/client/runtime.ts`，打包脚本把它标成 external 由宿主从基线模块表解析；它是 shell 静态模块表的成员，不会多出第二份实例。

## 浏览器本地状态：复用官方 store 引擎与座位

**展示方式（按工作区 / 平铺）、指示器样式与三层折叠态都是浏览器本地偏好**，不是分组元数据：它们不进宿主的存储域，也不随快照往返。这一层整段照官方 `ui-workspace` 管 `groupBy` 的做法：

| 环节 | 用的东西 |
| --- | --- |
| 状态与持久化 | `@deepseek-ai/dsh-client-store` 的 `defineStore`（`persist` 写 localStorage） |
| 交给组件 | 插槽注册项的 `store` 座位——渲染器绑出 `useStore` 选择器与已绑定的 `actions` |
| 注册 | 生产形态挂在 `sidebar.workspaces`（root 作用域），对照 tab 挂在 `sidebar.right.pane.tab`（session 作用域） |

**这两个座位的定义都写在源码树里**（`src/client/store/viewMode.ts` 的 `createViewModeStore`），但 `defineStore` 是值导入，因此打包脚本必须把 `@deepseek-ai/dsh-client-store` 标成 external 由宿主从基线模块表解析。漏标会让产物打进第二份引擎、出现第二个 store 实例。

**对照模式下必须共享同一个实例。** `sidebar.right.pane.tab` 是 session 作用域的座位，渲染器会按会话各调一次 `create`；直接用原句柄会让展示方式变成「每个会话各存一份」，切会话就变回「按工作区」。因此 `apply` 里建一次实例，用 `sharedViewModeStore` 把 `create` 收成恒返回它，两条注册路径读到的才是同一份设置、同一个持久化键。官方的视图状态存储也是这么做的（`{ ...viewHandle, create: () => viewInstance }`）。

存储键取 `dsh.workspace-plus.view.v1`，与官方 `dsh.workspace.view.*` 不共用：两者是两套独立的界面状态，共用键会让两边互相覆盖。也**不跟着官方升版本号**：官方升到 `.v5` 是它自己排布演进的事，本包这一份靠归一化兜缺省，升版本只会顺手丢掉用户已选的偏好。

**这份 store 里的东西一律不逐层传 props，统一经 provider + 具名 hook 取。** 两个 hook 按「装什么」分工，各自带一个 provider：

| hook | 装什么 | 消费方 |
| --- | --- | --- |
| `useLocalViewOptions.ts` | 展示方式、指示器样式 | `ViewOptionsMenu`（两项设置在面板里）、会话行外壳（指示器样式影响每行的字形）、`RegionListArea`（展示方式决定三条分支） |
| `useExpansion.ts` | 三层折叠态的读与取反 | `RegionListArea`（虚拟分组段、未分组桶、工作区行）、`WorkspaceSection`（组内会话分组） |

驱动这条规则的是**消费方散布**，不是「store 的东西特殊」：这两类值的消费点都穿过整棵渲染树，逐层传会让每一层都被迫声明一圈与自己无关的签名，而中间层（例如 `WorkspaceSection`）还得为此多收一个它不用的 `workspaceId`（现在它确实要拿这个 id 才能定位组内分组，但那本来就是它作为「一个工作区区块」应有的身份）。

**另一条边界要一并记清**：走 hook 的只有**浏览器本地 store**里的值。其余状态仍按各渲染区实际消费的形状下发：

| 状态 | 存放 | 怎么到达消费方 |
| --- | --- | --- |
| 展示方式、指示器样式 | 浏览器 store | `useLocalViewOptions()` |
| 三层折叠态 | 浏览器 store | `useExpansion()` |
| 子工作区嵌套开关（`nested`） | 宿主存储域（随快照往返） | 区域容器当 props 下发 |
| 搜索状态、浮层开合、揭示标记 | 组件内 `useState` | 区域容器合成 `RegionUiState` / `RegionOverlay` 后下发 |
| 分组快照与派生布局 | 组件内 state + 纯派生 | 各渲染区按 shape 收窄（`WorkspaceNodeScope` 等） |

「写到展开」那三个入口（`expandWorkspace` / `expandVirtualWorkspace` / `expandGroup`）**不进 hook**：它们只在揭示搜索结果与新建会话前由容器调用，是编排而不是共享读数，因此留在容器内部。

## 折叠态的展开规则

官方把工作区层的展开记录也存进同一份 store（`groupExpansion`），并用 **`boolean | undefined` 三态**把「用户没碰过」与「用户显式选过」分流。本包复用这套三态机制（记录形状与分层见[数据存储](data-storage.md)），展开规则如下：

| 情形 | 展开态 |
| --- | --- |
| 键缺席、工作区无父（顶层 / 一级目录） | 展开 |
| 键缺席、工作区有父（子工作区） | 折叠 |
| 键缺席、工作区分组 | 展开 |
| 键缺席、会话分组 | 折叠 |
| 键已存在 | 按记录，覆盖上面的默认 |
| 新建工作区（真的落在某个父下面时） | 写展开，连同它的父链 |
| 揭示搜索结果 | 写展开，除非该层已显式展开 |

前两行与官方**不同**：官方是「有孩子就展开、叶子折叠」。反例是 `repo/src`——有父、自己还有子节点，官方展开而本包折叠。

「写展开」的判据与官方那条 effect 也不同：官方是「只在显式为 `false` 时才写 `true`」，本包是「除非显式为 `true`，否则写展开」。这不是独立的一条设计，而是上面默认值的直接结果——本包对子工作区与会话分组默认折叠，只补显式 `false` 的键会漏掉绝大多数需要展开的情形。

**没有移植**官方那条「当前会话所在工作区若缺席就补 `true`」的自动展开 effect。

官方那套「折叠时每范围只渲染几条会话」的上限本包另有一份实现，见[会话折叠](session-collapse.md)：控件与文案沿用官方的 `sessions.expand` / `sessions.collapse`，判据换成「3 天内用过的窗口 + 3 条下限」，展开态与官方一样留在组件内 state。

记录分三层存（`expansion.workspace` / `.virtualWorkspace` / `.group`），而不是官方那一张 `groupExpansion`：三层的键形态本就不同（会话分组是 `workspaceId:groupId` 的二元组），分开存省掉自造前缀，也因为三层的清理策略不同（见[数据存储](data-storage.md)）。动作命名刻意避开 `groupExpansion`——官方那个名字在官方语境里指**工作区**，而本包的 `group` 专指会话分组，照抄会把读者引向错误的一层。

## 语言包

文案分两层，都是官方包的结构：

| 模块 | 内容 |
| --- | --- |
| `locales.ts` | 命名空间名 `NS`、`zh` / `en` 字典、键域类型，以及 `LocaleNamespaceMap` 声明 |
| `labels.ts` | 只有投影：`regionLabels(t, tWorkspace, tSidebar)` 把翻译函数绑成 `RegionLabels` 契约 |

命名空间取短名 `workspacePlus`（官方插件的命名空间都是短名：`workspace` / `sidebar` / `goal` / `reference` …），不是包名。

**官方已有的文案不复制，直接读官方命名空间**：区域标题、工作区改名/删除、会话行标签、状态点、空态这些 `workspace` 命名空间已有的词，`regionLabels` 逐键取官方（`section.workspaces` / `actions.workspace.aria` / `actions.session.aria` / `rename.workspace.title` / `delete.desc` / `status.*` 等），本包字典里不存副本。这样官方改措辞时本包自动跟随，两处同屏也不会出现两套说法。这也是官方的既有做法：`ui-attachment` 就注册自己的命名空间，却用 `locale: "conversation"` 读 `ui-conversation` 的文案。

悬停卡片的文案同样一个键都不用加：创建时刻取官方 `hover.created` + `date.ymd`，复制提示取 `common` 的通用词 `copy`、成功反馈取 `hover.copied`，卡片那份相对时间取 `time.ago`；会话卡片里「空闲」那一条取官方的 `status.idle`——行首不画点但卡片要把它列出来，那个词官方本来就有，不另造。

会话菜单的「复制 Session ID」与它的成功提示也一个键都不加：取官方 `menu.sessionId` / `toast.sessionIdCopied`。反过来**分组那一份是本包自有的**——官方没有「复制分组 ID」这种说法。失败提示又回到官方：`toast.sessionIdCopyFailed`（「复制失败，请重试」）不点名对象，会话与两级分组的复制失败共用它，本包字典里不存副本。

本包字典只剩官方没有对应词的键，按族归并如下：

| 族 | 键 | 管什么 |
| --- | --- | --- |
| 会话分组 | `newGroup` `renameGroup` `deleteGroup` `groupNamePrompt` `delete.desc.group` `moveToGroup` `ungroup` `copyGroupId` `groupIdCopied` `actions.group.aria` | 工作区内的会话分组：入口、建、改名、删除、移入 / 移出、复制 ID，以及分组行的无障碍标签 |
| 工作区分组 | `newVirtualWorkspace` `menu.newVirtualWorkspace` `renameVirtualWorkspace` `deleteVirtualWorkspace` `virtualWorkspaceNamePrompt` `delete.desc.virtualWorkspace` `moveToVirtualWorkspace` `ungroupWorkspace` `copyVirtualWorkspaceId` `virtualWorkspaceIdCopied` `virtualWorkspaceEmpty` `actions.virtualWorkspace.aria` | 根节点上的工作区分组：入口、建、改名、删除、移入 / 移出、复制 ID、空态与无障碍标签 |
| 子工作区嵌套 | `nested.setting` `nested.disable` `nested.disableTitle` `nested.disableDesc` `nested.disabledNote` `nested.reEnableHint` `nested.moveToGroup` `nested.ungroupChild` `nested.inGroup` `nested.groupEmpty` | 开关与它的关闭确认、移入 / 移出分组、父工作区标注、组内空态 |
| 工作区选择器 | `picker.entry` `picker.change` `picker.all` `picker.recent` `picker.pinned` `picker.pin` `picker.unpin` `picker.rename` `picker.remove` `picker.followFocus` `picker.focusNewTitle` `picker.focusNewDesc` `picker.focusNewConfirm` | 面板入口与三个分区、条目行内的置顶 / 改名 / 删除、新增工作区时的聚焦确认 |
| 展示方式 | `viewMode.label` `viewMode.workspace` `viewMode.flat` | 按工作区 / 平铺 |
| 状态指示器 | `indicator.label` `indicator.icon` `indicator.bar` | 图标 / 色条 |
| 对照模式与说明 | `compareTabDescription` | 对照 tab 的描述、实验特性说明 |

完整键集由 `labels.test.ts` 逐个列出，新增文案时那里会提醒重新确认它是否真的官方没有；本表只按族归并，不重复那份清单。

**「添加工作区」与「搜索」的文案反过来，能用官方键的一律不倒抄**：添加入口取官方 `workspace.add`、错误框取 `folderError.title` 与 `folderError.retry`；搜索的入口 tooltip、输入框与结果区取官方 `search` / `search.sessions.aria` / `search.placeholder` / `search.clear` / `search.results.aria` / `search.noMatches` / `search.hasMore`。两处容易走错：

- 添加入口是 `workspace.add`（「添加工作区」），不是 `menu.addWorkspace`（「添加工作区…」）——后者是工作区列表菜单里那一项，带省略号表示还要再选一次。
- 分组 `+` 的按钮标签直接复用官方的 `actions.newSession.aria`，语义完全相同，不另造同义键。反过来 `actions.group.aria` 是官方没有的——官方只有工作区与会话两个无障碍标签。

`labels.test.ts` 还会断言字典里没有任何与官方重合的键，避免以后又抄回来。

**「重命名」这个动作有两个键，不是同一个文案。** 菜单项用官方的通用动词 `rename`（`重命名` / `Rename`），对话框标题才用点明对象的键。这不是本包的取舍，而是照官方 `ui-workspace` 抄的：

| 位置 | 官方用的键 | 中文 |
| --- | --- | --- |
| 工作区行菜单项 | `rename` | 重命名 |
| 会话行菜单项 | `rename` | 重命名 |
| 重命名工作区对话框标题 | `rename.workspace.title` | 重命名工作区 |
| 重命名会话对话框标题 | `rename.session.title` | 重命名会话 |

两个菜单项都用通用动词，只有对话框标题点明对象。本包照此分工，三个容器行都归入同一条规则：

| 位置 | 本包用的键 | 来源 | 中文 |
| --- | --- | --- | --- |
| 工作区 / 会话分组行 / 工作区分组行菜单项 | `rename` | 官方 `workspace` | 重命名 |
| 重命名工作区对话框标题 | `rename.workspace.title` | 官方 `workspace` | 重命名工作区 |
| 重命名分组对话框标题 | `renameGroup` | 本包自有 | 重命名分组 |
| 重命名工作区分组对话框标题 | `renameVirtualWorkspace` | 本包自有 | 重命名工作区分组 |

`RegionLabels` 因此暴露 `rename`（菜单项，三个容器行共用）、`renameWorkspace`、`renameGroup` 与 `renameVirtualWorkspace`（各自的对话框标题）四个字段。三类容器行都取 `labels.rename`——它们各自用 `useLocale()` 取，不再经由派生的文案包；三处 `NameDialog` 的 `title` 取各自那个。

顺带一个容易走错的点：`rename` 只在官方 `workspace` 命名空间里，**不在** `common` 里——`common` 收的是「确定 / 取消 / 复制 / 删除 / 编辑」这类跨功能标准词，其中并没有 `rename`。所以这一项必须走 `tw('rename')`；写成 `t('rename')` 会被 tsc 直接拒绝（本包自己的键域里没有它，`common` 也没兜住）。

三个命名空间的取用方式：

- 本包自己的 `workspacePlus` 由插件入口 `ctx.locale.register(NS, { zh, en })` 注册，字典键域由 `LocaleNamespaceMap` 声明，因此 tsc 会拒绝漏键或错键；组件侧走插槽的 `locale: NS` 座位。
- 官方 `workspace` 由官方包自己注册，本包只**读**：`locale.bind('workspace')` 取翻译函数后随 inject 结果传下去。`bind` 返回稳定引用且**调用时才读当前语言**，因此既不必占用插槽座位，也不会冻结在注册那一刻。
- 官方 `sidebar` 同样只读：行右键菜单的「新建会话」项取它新建按钮的动词短语 `session.new.label`（见 [交互细节与官方对齐依据](ui-details.md) 的「行右键菜单」）。这个键在 `sidebar` 而不在 `workspace` 里——后者只有名词形态的 `session.new`（「新会话」）。

通用词（`ok` / `cancel` / `close`）不在本包字典里：它们走官方 `common` 命名空间，由拿到 `t` 座位的对话框组件直接解析，查找链在命名空间未命中后回退到 `common`。
