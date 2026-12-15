import * as React from 'react'

/**
 * 把一个菜单项 `label` 铺成纯文本
 *
 * 条目文案是字符串或带元素的 label，这里递归取元素树里的文本，断言因此不必自己拆那一层包装
 * @param label - 菜单项的 label（字符串、元素或它们组成的数组）
 * @returns 树里所有文本拼接出的文案
 */
export function menuLabelText(label: unknown): string {
  if (typeof label === 'string' || typeof label === 'number') return String(label)
  if (Array.isArray(label)) return label.map(menuLabelText).join('')
  if (!React.isValidElement(label)) return ''
  const el = label as React.ReactElement & { props: { children?: unknown } }
  return menuLabelText(el.props.children)
}
