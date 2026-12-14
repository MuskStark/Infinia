// auth page copy, Chinese source (specs/website R14, R19; specs/account S-24).
// The portal pages and the authorize page fill it.
export const authZh = {
  'auth.field.email': '邮箱',
  'auth.field.displayName': '显示名',
  'auth.field.password': '口令',
  'auth.field.confirm': '确认口令',
  'auth.field.emailRequired': '请输入邮箱',
  'auth.field.emailInvalid': '邮箱格式不正确',
  'auth.field.passwordRequired': '请输入口令',
  'auth.field.passwordLength': '口令需 8–128 个字符',
  'auth.field.displayNameLength': '显示名需 1–32 个字符',
  'auth.field.confirmMismatch': '两次输入的口令不一致',

  'auth.signIn.description': '使用你的 Infinia 账号继续。',
  'auth.signIn.submit': '登录',
  'auth.signIn.noAccount': '还没有账号？',
  'auth.signIn.toSignUp': '注册',

  'auth.signUp.description': '创建一个 Infinia 账号。',
  'auth.signUp.submit': '注册',
  'auth.signUp.haveAccount': '已有账号？',
  'auth.signUp.toSignIn': '登录',

  'auth.forgot.description': '输入注册时使用的邮箱，我们会把重置链接发送给你。',
  'auth.forgot.submit': '发送重置邮件',
  'auth.forgot.sent': '如果该邮箱已注册，我们已发出重置邮件。',
  'auth.forgot.back': '返回登录',

  'auth.reset.description': '为你的账号设置一个新的登录口令。',
  'auth.reset.submit': '重置口令',
  'auth.reset.incomplete': '链接不完整。',
  'auth.reset.done': '已重置口令。',
  'auth.reset.toSignIn': '去登录',

  'auth.verify.done': '邮箱已验证，账号：{{email}}',
  'auth.verify.toAccount': '去账号中心',
  'auth.verify.backHome': '回首页',

  'auth.authorize.title': 'Infinia 桌面应用请求访问你的账号',
  'auth.authorize.scope': '授权后，Infinia 桌面应用将读取你的显示名与邮箱。',
  'auth.authorize.allow': '授权并继续',
  'auth.authorize.deny': '取消',
  'auth.authorize.invalidTitle': '授权请求不完整或不合法',
  'auth.authorize.invalidDescription': '请从 Infinia 桌面应用重新发起登录。',
} as const
