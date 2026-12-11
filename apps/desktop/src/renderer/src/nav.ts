/**
 * Sidebar navigation and top-level routes (hash routes, e.g. #/bank).
 * Order and labels follow the prototype sidebar (design/prototype/assets/shell.js).
 */

export type IconName =
  | 'bank'
  | 'import'
  | 'review'
  | 'papers'
  | 'exports'
  | 'taxonomy'
  | 'settings'
  | 'basket'
  | 'sun'
  | 'moon'

export type NavKey = 'bank' | 'import' | 'review' | 'papers' | 'exports' | 'taxonomy' | 'settings'

export interface NavItem {
  key: NavKey
  /** Route path, without the leading '#'. */
  path: `/${string}`
  /** Sidebar label. */
  label: string
  /** Topbar page title. */
  title: string
  icon: IconName
  /** Placeholder copy until the page is built: what the page is for. */
  summary: string
  /** Placeholder copy: which stage builds the page. */
  stage: string
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    key: 'bank',
    path: '/bank',
    label: '题库',
    title: '题库',
    icon: 'bank',
    summary: '按年级、章节、标签和关键词查找题目，挑进选题篮。',
    stage: 'S4 题库与分类'
  },
  {
    key: 'import',
    path: '/import',
    label: '导入',
    title: '导入',
    icon: 'import',
    summary: '导入 Word、PDF 试卷，自动切成单题后送去审核。',
    stage: 'S3 Word 导入，S6 PDF 导入'
  },
  {
    key: 'review',
    path: '/review',
    label: '待审核',
    title: '待审核',
    icon: 'review',
    summary: '对照原文逐题核对识别结果，通过后入库。',
    stage: 'S3 Word 导入与审核'
  },
  {
    key: 'papers',
    path: '/papers',
    label: '组卷',
    title: '组卷',
    icon: 'papers',
    summary: '把选题篮里的题排成试卷，调整顺序和分值后导出。',
    stage: 'S5 组卷与导出'
  },
  {
    key: 'exports',
    path: '/exports',
    label: '导出记录',
    title: '导出记录',
    icon: 'exports',
    summary: '查看导出过的试卷，打开文件或复制为新草稿。',
    stage: 'S5 组卷与导出'
  },
  {
    key: 'taxonomy',
    path: '/taxonomy',
    label: '分类管理',
    title: '分类管理',
    icon: 'taxonomy',
    summary: '维护章节树和标签。',
    stage: 'S4 题库与分类'
  },
  {
    key: 'settings',
    path: '/settings',
    label: '设置',
    title: '设置',
    icon: 'settings',
    summary: '大模型服务、外部工具、数据目录和外观。',
    stage: 'S1 设置页'
  }
]

export const DEFAULT_PATH = '/bank'

/** Nav item whose path matches the start of `pathname` (e.g. '/bank/q01' -> bank). */
export function findNavItem(pathname: string): NavItem | undefined {
  if (pathname.startsWith('/questions/')) return NAV_ITEMS.find((item) => item.key === 'bank')
  return NAV_ITEMS.find((item) => pathname === item.path || pathname.startsWith(`${item.path}/`))
}
