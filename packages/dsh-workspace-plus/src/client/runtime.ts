/**
 * 基线模块的运行时引用面
 *
 * `@deepseek-ai/dsh-client-ui-primitives/client` 只存在于客户端模块系统的基线静态模块表，没有独立安装形态
 * 值导入集中在这一处，打包脚本把它标成 external 由宿主解析，类型直接从同名包的 `/client` 入口取得
 *
 * 字形名不带尺寸后缀，线宽由 `Regular` / `Medium` 变体承担
 * 本包一律取 `Regular`，与官方侧边栏行内图标的取值一致
 */

export {
  Button,
  HoverCard,
  IconArchiveOutlineRegular,
  IconBranchOutlineRegular,
  IconCheckOutlineRegular,
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCloseFillRegular,
  IconCopyOutlineRegular,
  IconEditOutlineRegular,
  IconEllipsisOutlineRegular,
  IconFlatListOutlineRegular,
  IconFolderCloseRegular,
  IconFolderOpenRegular,
  IconNewChatOutlineRegular,
  IconPanelLeftOutlineRegular,
  IconPinFillRegular,
  IconPinOutlineRegular,
  IconPlusOutlineRegular,
  IconProjectAddOutlineRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  IconSlidersTwoOutlineRegular,
  IconTrashOutlineRegular,
  IconTriangleRightFillRegular,
  IconWarningOutlineRegular,
  IconWorkspaceTreeOutlineRegular,
  Input,
  Menu,
  Modal,
  StateDot,
  Switch,
  Toast,
  Tooltip,
  relativeTime,
  useRowDragPreview,
  writeClipboard,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
