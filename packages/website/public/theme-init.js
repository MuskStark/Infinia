// Theme bootstrap (specs/website R3, R22). Runs before first paint from an
// external file so the host's CSP needs no inline scripts. The ui stylesheet
// reads two switches — the `dark` class and the `data-theme` attribute — so
// both are set here, from the stored preference or the system setting.
(function () {
  var stored = null
  try {
    stored = window.localStorage.getItem('infinia.site.theme')
  } catch (error) {
    stored = null
  }
  var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  var dark = stored === 'dark' || ((stored === null || stored === 'system') && prefersDark)
  var root = document.documentElement
  document.documentElement.classList.toggle('dark', dark)
  root.dataset.theme = dark ? 'dark' : 'light'
})()
