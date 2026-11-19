/** Palettes live in index.css as [data-theme=…]; `dark` says whether dark: variants apply. */
export const THEMES = [
  { id: 'system', label: 'System', dark: null },
  { id: 'light', label: 'Light', dark: false },
  { id: 'dark', label: 'Dark', dark: true },
  { id: 'beige', label: 'Beige', dark: false },
  { id: 'one-dark', label: 'One Dark', dark: true },
  { id: 'github-light', label: 'GitHub Light', dark: false },
  { id: 'github-dark', label: 'GitHub Dark', dark: true },
] as const

export type ThemeId = (typeof THEMES)[number]['id']

const osDark = matchMedia('(prefers-color-scheme: dark)')

export function getTheme(): ThemeId {
  try {
    const t = localStorage.getItem('theme')
    if (THEMES.some(x => x.id === t)) return t as ThemeId
  } catch { /* storage blocked: fall back to system */ }
  return 'system'
}

export function applyTheme(id: ThemeId) {
  const t = THEMES.find(x => x.id === id)!
  const dark = t.dark ?? osDark.matches
  const root = document.documentElement
  root.classList.toggle('dark', dark)
  root.dataset.theme = id === 'system' ? (dark ? 'dark' : 'light') : id
  try { localStorage.setItem('theme', id) } catch { /* ignore */ }
}

osDark.addEventListener('change', () => getTheme() === 'system' && applyTheme('system'))
