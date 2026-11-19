import { useState } from 'react'
import { Palette } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { THEMES, applyTheme, getTheme, type ThemeId } from '@/theme'

export function ThemeSelect() {
  const [theme, setTheme] = useState<ThemeId>(getTheme)
  return (
    <Select items={THEMES.map(t => ({ value: t.id, label: t.label }))} value={theme} onValueChange={v => { if (!v) return; setTheme(v as ThemeId); applyTheme(v as ThemeId) }}>
      <SelectTrigger className="w-full" aria-label="Theme"><Palette /><SelectValue /></SelectTrigger>
      <SelectContent>{THEMES.map(t => <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>)}</SelectContent>
    </Select>
  )
}
