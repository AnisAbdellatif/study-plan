import { DrizzleQueryError } from 'drizzle-orm'

/**
 * What may be logged of an error. Database errors repeat the query's parameters and the failing row, which is
 * student data, so only the statement, the error code, the constraint and the stack frames are kept.
 */
export function loggableError(error: unknown): unknown {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    const driver = (cause instanceof DrizzleQueryError ? cause.cause : cause) as
      | { severity?: string; code?: string; constraint?: string; constraint_name?: string }
      | undefined
    if (!(cause instanceof DrizzleQueryError) && driver?.severity === undefined) continue
    const stack = cause.stack ?? ''
    const frames = stack.includes(cause.message)
      ? stack.slice(stack.indexOf(cause.message) + cause.message.length)
      : ''
    const details = [driver?.code, driver?.constraint ?? driver?.constraint_name].filter(Boolean).join(' ')
    const statement = cause instanceof DrizzleQueryError ? `: ${cause.query}` : ''
    return `Database error ${details || 'without a code'}${statement}${frames}`
  }
  return error
}
