import i18n from '../i18n/index.ts'

export const MIN_PASSWORD_LENGTH = 10

export interface AuthError {
  status?: number
  code?: string
}

/**
 * The result of an auth request; a request that never got an answer counts as an error too. The client's own
 * `catchAllError` option is no replacement: with it, an offline session check would stay pending for ever.
 */
export async function authResult<T extends { error: AuthError | null }>(
  request: Promise<T>,
): Promise<T | { data: null; error: AuthError }> {
  try {
    return await request
  } catch {
    return { data: null, error: { code: 'NETWORK_ERROR' } }
  }
}

export function describeAuthError(error: AuthError): string {
  if (error.code === 'EMAIL_REQUIRED') return i18n.t('auth:errors.emailRequired')
  if (error.code === 'INVALID_EMAIL') return i18n.t('auth:errors.invalidEmail')
  if (error.code === 'PASSWORD_REQUIRED') return i18n.t('auth:errors.passwordRequired')
  if (error.code === 'PRIVACY_REQUIRED') return i18n.t('auth:errors.privacyRequired')
  if (error.code === 'PASSWORD_TOO_SHORT')
    return i18n.t('auth:errors.passwordTooShort', { min: MIN_PASSWORD_LENGTH })
  if (error.code?.startsWith('USER_ALREADY_EXISTS')) return i18n.t('auth:errors.userExists')
  if (error.code === 'INVALID_TOKEN') return i18n.t('auth:errors.invalidToken')
  switch (error.status) {
    case 401:
      return i18n.t('auth:errors.invalidCredentials')
    case 403:
      return i18n.t('auth:errors.emailNotVerified')
    case 429:
      return i18n.t('auth:errors.tooManyAttempts')
    default:
      return i18n.t('auth:errors.generic')
  }
}
