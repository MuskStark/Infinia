import type { Dictionary } from './en.js'

export type { Dictionary }

/** User-facing text of the Learning Progress App — zh-CN. The keys must match en.ts
 * exactly (compile time via Dictionary, runtime via i18n.test.ts); the strings are
 * verbatim from specs/happylearning 界面. */

export const zh: Dictionary = {
  'app.title': '学习进度',

  'section.config': '01 / 登录配置',
  'section.lessons': '02 / 课程列表',
  'section.detail': '课程详情',

  'common.loading': '加载中…',
  'common.previous': '上一页',
  'common.next': '下一页',
  'common.page': '第 {page} 页',
  'common.back': '返回列表',
  'common.dash': '—',
  'common.none': '无',

  'config.pick': '选择配置文件',
  'config.pickHint': '选择从原项目导出的 JSON 配置文件（netschool-headers.json）。',
  'config.baseUrl': '平台地址',
  'config.statusOk': '已配置',
  'config.statusNone': '未配置',
  'config.clear': '清除配置',
  'config.passkey': 'PASSKEY',
  'config.passkeyPlaceholder': '粘贴浏览器里复制的整串 Cookie',
  'config.savePasskey': '保存并刷新',
  'config.forgetPasskey': '忘记密钥',
  'config.privacy': '密钥只保存在本机，加密封存；不会出现在日志或对话里。',
  'config.savedNotice': '配置已保存。',
  'config.clearedNotice': '配置已清除。',
  'config.passkeySaved': 'PASSKEY 已保存。',
  'config.passkeyCleared': '已忘记 PASSKEY。',
  'config.readFailed': '配置文件读取失败。',

  'progress.major': '专业课程',
  'progress.elective': '选修课程',
  'progress.hours': '{total} / {goal} 学时',
  'progress.percent': '{n}% 完成',
  'progress.done': '已达标',
  'progress.remain': '剩余 {n}',

  'lessons.kindMajor': '专业',
  'lessons.kindElective': '选修',
  'lessons.empty': '本页暂无课程。',
  'lessons.hours': '学时',
  'lessons.course': '课程',
  'lessons.status': '状态',
  'lessons.passed': '已通过',
  'lessons.failed': '未通过',

  'detail.learned': '已学 {learned} 秒 / {total} 秒',
  'detail.completed': '已完成',
  'detail.empty': '这门课没有课件记录。',
  'detail.loading': '正在加载课程…',

  'errors.sessionExpired': '登录已过期，请在浏览器重新复制 PASSKEY。',
  'errors.notConfigured': '尚未配置学习平台，请先上传配置文件并保存 PASSKEY。',
  'errors.configInvalid': '配置文件无效：{detail}',
  'errors.passkeyMissingToken': 'PASSKEY 里没有 m0biletoken 令牌，请复制完整的 Cookie。',
  'errors.platformUnreachable': '无法连接学习平台，请检查网络后重试。',
  'errors.platformHttp': '学习平台请求失败（{detail}）。',
  'errors.platformBadJson': '学习平台返回的不是有效 JSON。',
  'errors.platformRejected': '学习平台拒绝了请求：{detail}',
  'errors.progressMissing': '学习平台响应缺少进度数据。',
  'errors.denied': '操作被拒绝。',
  'errors.unknown': '学习操作失败',
}
