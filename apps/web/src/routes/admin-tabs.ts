/** Tabs of the admin dashboard, in display order. The value is the `?tab=` search param. */
export const ADMIN_TABS = ['overview', 'accounts', 'presets', 'assistant', 'settings', 'log'] as const
export type AdminTab = (typeof ADMIN_TABS)[number]

export const isAdminTab = (value: unknown): value is AdminTab => ADMIN_TABS.includes(value as AdminTab)

/**
 * The overview is the default and stays out of the address. An unknown value needs the explicit `undefined`:
 * the router merges this over the raw search, so a missing key would let it through.
 */
export const validateAdminSearch = (search: Record<string, unknown>): { tab?: AdminTab | undefined } => ({
  tab: isAdminTab(search.tab) && search.tab !== 'overview' ? search.tab : undefined,
})
