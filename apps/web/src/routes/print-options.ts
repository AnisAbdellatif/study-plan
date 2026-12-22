/** Paper orientations of the print page. The value is the `?orientation=` search param. */
export const PRINT_ORIENTATIONS = ['portrait', 'landscape'] as const
export type PrintOrientation = (typeof PRINT_ORIENTATIONS)[number]

/**
 * Portrait is the default and stays out of the URL. An unknown value needs the explicit `undefined`:
 * the router merges this over the raw search, so a missing key would let it through.
 */
export const validatePrintSearch = (
  search: Record<string, unknown>,
): { orientation?: 'landscape' | undefined } => ({
  orientation: search.orientation === 'landscape' ? 'landscape' : undefined,
})
