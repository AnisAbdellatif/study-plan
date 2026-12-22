import { useTranslation } from 'react-i18next'
import { useAnnounce } from '../announcer.tsx'
import { MenuGroup, MenuGroupLabel, MenuItem, MenuSeparator } from '../ui/menu.tsx'
import type { BoardActions } from './board-actions.ts'

/** Card menu items that move a card one place up or down in its semester, for everyone who does not drag. */
export function ReorderItems({
  id,
  name,
  columnId,
  index,
  lastIndex,
  onMove,
}: {
  id: string
  name: string
  columnId: string | null
  index: number
  lastIndex: number
  onMove: BoardActions['onMove']
}) {
  const { t } = useTranslation('board')
  const announce = useAnnounce()
  if (columnId === null) return null
  const moveTo = (target: number) => {
    onMove(id, columnId, target)
    // Replaces the board's message, which only names the semester.
    announce(t('announce.reordered', { name, position: target + 1, total: lastIndex + 1 }))
  }
  return (
    <>
      <MenuGroup>
        <MenuGroupLabel>{t('card.reorder')}</MenuGroupLabel>
        <MenuItem disabled={index <= 0} onClick={() => moveTo(index - 1)}>
          {t('card.moveUp')}
        </MenuItem>
        <MenuItem disabled={index >= lastIndex} onClick={() => moveTo(index + 1)}>
          {t('card.moveDown')}
        </MenuItem>
      </MenuGroup>
      <MenuSeparator />
    </>
  )
}
