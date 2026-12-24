// The light or dark choice made with the theme button in the foot of the left panel (<ui-sidebar-foot>), as this browser
// remembers it (localStorage `ignite-theme`, written by src/state/theme.ts). Loaded in <head> without `defer`, so the
// choice shows before the first paint (the pages run under script-src 'self': no inline script). light and dark set
// html[data-ui-theme], system removes it (the device's own scheme).
(function () {
  'use strict'
  var mode = null
  try { mode = localStorage.getItem('ignite-theme') } catch (e) { /* private mode: nothing stored */ }
  var root = document.documentElement
  if (mode === 'light' || mode === 'dark') root.setAttribute('data-ui-theme', mode)
  else if (mode === 'system') root.removeAttribute('data-ui-theme')
})()
