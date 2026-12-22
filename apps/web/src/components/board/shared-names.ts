import type { PlanModule } from '@study-plan/shared'

/** Names that more than one module has. Only codes are unique, so lists show the code next to these names. */
export function sharedNames(modules: readonly Pick<PlanModule, 'name'>[]): Set<string> {
  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const { name } of modules) (seen.has(name) ? shared : seen).add(name)
  return shared
}
