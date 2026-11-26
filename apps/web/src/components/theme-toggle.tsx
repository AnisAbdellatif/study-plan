import { Moon, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { setTheme, THEME_CHOICES, type ThemeChoice, useTheme, useThemeChoice } from '../lib/theme.ts'
import { Button } from './ui/button.tsx'
import { MenuContent, MenuRadioGroup, MenuRadioItem, MenuRoot, MenuTrigger } from './ui/menu.tsx'

/** Light, dark or the system setting. Until the first choice the system setting decides. */
export function ThemeToggle() {
  const { t } = useTranslation()
  const theme = useTheme()
  const choice = useThemeChoice()
  const label = t('theme.label')
  return (
    <MenuRoot>
      <MenuTrigger render={<Button variant="ghost" size="icon" aria-label={label} title={label} />}>
        {theme === 'dark' ? <Moon aria-hidden className="size-4" /> : <Sun aria-hidden className="size-4" />}
      </MenuTrigger>
      <MenuContent>
        <MenuRadioGroup value={choice} onValueChange={(value) => setTheme(value as ThemeChoice)}>
          {THEME_CHOICES.map((option) => (
            <MenuRadioItem key={option} value={option}>
              {t(`theme.${option}`)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </MenuRoot>
  )
}
