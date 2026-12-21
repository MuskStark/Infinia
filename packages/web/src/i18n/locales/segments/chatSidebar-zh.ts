// Chat sidebar strings added by the Cherry alignment cards of 2026-12-14 — split
// from the base bundle so every locale file stays under the 500-line rule;
// locales/zh.ts merges this into the default export.
// Card W-E (2026-12-15, specs/web R162/R164): the sidebar search's zero-match
// empty state and the hover preview's updated-time label. The search
// placeholder reuses the existing `app.sidebar.search`; the follow-default
// model line reuses `app.chat.picker.model.followDefaultWith`.
const chatSidebarZh: Record<string, string> = {
  'app.sidebar.searchEmpty': '没有匹配的会话',
  'app.sidebar.preview.updated': '更新时间 {{time}}',
}

export default chatSidebarZh
