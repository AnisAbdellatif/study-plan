/** Ways to add a programme on the start page, in tab order. The value is the `?method=` search param. */
export const START_METHODS = ['template', 'file', 'llm'] as const
export type StartMethod = (typeof START_METHODS)[number]

export const isStartMethod = (value: unknown): value is StartMethod =>
  START_METHODS.includes(value as StartMethod)

/**
 * Without a method the page picks one itself. An unknown value needs the explicit `undefined`:
 * the router merges this over the raw search, so a missing key would let it through.
 */
export const validateStartSearch = (
  search: Record<string, unknown>,
): { method?: StartMethod | undefined } => ({
  method: isStartMethod(search.method) ? search.method : undefined,
})
