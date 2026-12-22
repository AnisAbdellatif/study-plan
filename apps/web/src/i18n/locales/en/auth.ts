import type { auth as de } from '../de/auth.ts'
import type { Messages } from '../types.ts'

export const auth = {
  errors: {
    emailRequired: 'Please enter your email address.',
    invalidEmail: 'That doesn’t look like an email address.',
    passwordRequired: 'Please enter your password.',
    privacyRequired: 'Please confirm the privacy policy to create an account.',
    passwordTooShort: 'Your password needs at least {{min}} characters.',
    userExists: 'There is already an account with this email address. Sign in or reset your password.',
    invalidToken: 'This link is invalid or has expired. Request a new one.',
    invalidCredentials: 'The email address or password is wrong.',
    emailNotVerified: 'Please confirm your email address first, using the link we sent you.',
    tooManyAttempts: 'Too many attempts. Please wait a minute and try again.',
    generic: 'That didn’t work. Please try again later.',
    passwordsDiffer: 'The two passwords don’t match.',
    wrongPassword: 'The password is wrong.',
  },
  fields: {
    email: 'Email address',
    password: 'Password',
  },
  signIn: {
    verified: 'Your email address is confirmed. Sign in with your password.',
    verificationFailed:
      'This confirmation link is invalid or has expired. Sign in: if your address isn’t confirmed yet, you can then have a new link sent to you.',
    title: 'Sign in',
    intro: 'With an account, your plan is available on all your devices, not just in this browser.',
    verificationResent: 'We’ve sent you a new confirmation email.',
    resendVerification: 'Resend confirmation email',
    submit: 'Sign in',
    pending: 'Signing in…',
    forgotPassword: 'Forgot your password?',
    noAccount: 'No account yet? Sign up',
  },
  signUp: {
    title: 'Create an account',
    intro:
      'Afterwards you can save the plan from this browser to your account. All we need is your email address and a password.',
    passwordHint:
      'At least {{min}} characters. A long sentence is easier to remember than a short, complicated password.',
    privacyConsent: 'I have read and accept the <privacyLink>privacy policy</privacyLink>.',
    submit: 'Create account',
    pending: 'Creating account…',
    haveAccount: 'Already have an account? Sign in',
    checkTitle: 'Confirm your email address',
    checkText:
      'We’ve sent an email to <strong>{{email}}</strong>. Open the link in it to activate your account, then sign in with your password. The link is valid for one hour.',
    resent: 'We’ve sent you the email again.',
    resend: 'Resend email',
  },
  forgotPassword: {
    title: 'Forgot your password',
    sent: 'If there is an account with this address, we’ve sent you a link to reset your password. It is valid for one hour.',
    submit: 'Request link',
    back: 'Back to sign in',
    gradesWarning:
      'Your grades are encrypted with your password. After a reset, the grades saved so far can only be restored with the earlier password. If you’re still signed in on a device, export your plan there first.',
  },
  resetPassword: {
    invalidTitle: 'Invalid link',
    requestNew: 'Request a new link',
    title: 'Set a new password',
    done: 'Your password has been changed. You’ve been signed out everywhere else.',
    signInNow: 'Sign in now',
    newPassword: 'New password',
    repeatPassword: 'Repeat password',
    submit: 'Save password',
    gradesWarning:
      'Grades encrypted with your previous password can afterwards only be restored with that password.',
  },
  reminders: {
    title: 'Email reminders',
    intro:
      'We email you 3 days before the withdrawal deadline and 7 days before an exam, based on the exam dates in the plans saved to your account. The emails only contain module names and dates.',
    error: 'The setting couldn’t be loaded or saved. Please try again later.',
    label: 'Remind me of withdrawal deadlines and exams',
  },
  unsubscribe: {
    title: 'Turn off email reminders',
    incomplete:
      'This link is incomplete. Open it straight from the email, or turn off reminders in your account.',
    done: 'Reminders are turned off. You can turn them back on any time on your account page.',
    invalid: 'This link is invalid or has expired. You can turn off reminders in your account.',
    explanation: 'You won’t get any more reminders about withdrawal deadlines and exams.',
    submit: 'Turn off reminders',
    toAccount: 'Go to your account',
  },
  unsubscribeCalendar: {
    title: 'Turn off change alerts',
    done: 'Change alerts are turned off. You can turn them back on any time on the calendar page.',
    invalid: 'This link is invalid. You can turn off change alerts on the calendar page.',
    explanation: 'You won’t get emails any more when dates in your timetable change.',
    submit: 'Turn off change alerts',
    toCalendar: 'Go to the timetable calendar',
  },
  account: {
    loadingTitle: 'Account',
    title: 'Your account',
    unreachable: 'Your account can’t be reached right now. Check your internet connection and try again.',
    adminLink: 'Admin Dashboard',
    backToPlan: 'Back to your plan',
    backHome: 'Go to the home page',
    password: {
      title: 'Change password',
      intro:
        'For security, you change your password through a link we email you. It is valid for one hour and works only once.',
      submit: 'Send change link',
      pending: 'Sending…',
      resend: 'Send link again',
      sent: 'We’ve sent a link to <strong>{{email}}</strong>. After changing your password you’ll be signed out on all devices and sign in again with the new password.',
    },
    plan: {
      title: 'Plan',
      signedInAs: 'Signed in as <strong>{{email}}</strong>.',
      upload: 'Save plan to account',
      retry: 'Try again',
      open: 'Go to your plan',
      create: 'Create a plan',
    },
    plans: {
      title: 'Your plans',
      usage: '{{used}} of {{limit}} plans in use.',
      usageUnlimited_one: '{{count}} plan. As an admin you have no limit.',
      usageUnlimited_other: '{{count}} plans. As an admin you have no limit.',
      loadError: "Your plans couldn't be loaded.",
      empty: 'No plan in your account yet.',
      open: 'open in this browser',
      openAction: 'Open',
      openLabel: 'Open {{name}}',
      openError:
        'The plan couldn’t be opened. Check your internet connection and whether the plan in this browser is already saved to your account.',
      updated: 'Changed {{time}}',
      delete: 'Delete…',
      deleteLabel: 'Delete {{name}}',
      deleteError: "The plan couldn't be deleted. Please try again.",
      confirmTitle: 'Delete plan?',
      confirmDescription:
        '“{{name}}” and all its grades and share links will be deleted from your account. This can’t be undone.',
      confirm: 'Delete plan',
    },
    data: {
      title: 'Your data',
      intro:
        'Download everything stored in your account: your email address, plans, and active sign-ins. Grades are readable where this device can decrypt them; otherwise the file contains them encrypted.',
      exportError: 'The download didn’t work. Please try again.',
      exportFilename: 'study-planner-data.json',
      download: 'Download data (JSON)',
      signOut: 'Sign out',
    },
    delete: {
      title: 'Delete account',
      intro:
        'Permanently deletes your account and all plans in it from the server. The plan in this browser stays until you delete it yourself.',
      passwordLabel: 'Password to confirm',
      submit: 'Delete account…',
      confirmTitle: 'Delete your account for good?',
      confirmDescription:
        'Your account and all plans saved to it will be deleted right away. This can’t be undone.',
      confirm: 'Delete for good',
      superadmin:
        'This is the superadmin account. It can’t be deleted, so the platform always has someone in charge.',
    },
  },
  button: {
    signIn: 'Sign in',
    account: 'Account',
    manageAccount: 'Manage account',
    calendar: 'Timetable calendar',
    signOut: 'Sign out',
    unreachable: 'Account unreachable. Try again',
  },
  signOut: {
    unsavedTitle: 'Sign out and remove data that isn’t saved?',
    unsavedText:
      'This browser holds something that isn’t saved to your account: a plan, recent changes, or the backup of a plan that can’t be read. Signing out removes it from here for good. Export it first if you want to keep it.',
    unsavedConfirm: 'Sign out anyway',
    failedTitle: 'Signing out failed',
    failedText: 'You’re still signed in, and your plan is still in this browser.',
  },
  sync: {
    browserOnly: 'Only saved in this browser',
    connecting: 'Connecting to your account…',
    notInAccount: 'Not saved to your account yet',
    choose: 'Choose a plan',
    saving: 'Saving…',
    synced: 'Saved to your account, {{time}}',
    failed: 'Saving to your account failed',
    locked: 'Grades locked, password needed',
    gradesUnreadable: 'Saved grades can’t be read',
    grades: {
      lockedTitle: 'Unlock your grades on this device',
      lockedText:
        'Your grades are stored encrypted, so only you can read them. Enter your password to decrypt them on this device.',
      unlock: 'Unlock',
      signOut: 'Sign out',
      wrongPassword: 'That password isn’t correct.',
      unreadableTitle: 'Saved grades can’t be read',
      unreadableText:
        'The grades in your account were encrypted with an earlier password, for example before you reset it. The earlier password restores them; nothing else can.',
      previousPassword: 'Earlier password',
      stillUnreadable: 'The grades can’t be decrypted with this password.',
      discard: 'Continue without these grades…',
      discardTitle: 'Continue without the saved grades?',
      discardText:
        'Your plan loads without grades and target average and is saved to your account that way. The encrypted grades are then lost for good.',
      discardReplaces:
        '“{{name}}” in this browser is replaced by the plan from your account, including the grades in it.',
      discardConfirm: 'Continue without grades',
    },
    foreignPlan: {
      title: 'Another account’s plan in this browser',
      text: 'This browser still holds a plan from another account, with changes that aren’t saved there. Sign out and sign in with the other account to save them, or remove the plan.',
      discard: 'Remove plan…',
      discardTitle: 'Remove the other account’s plan?',
      discardText:
        'The unsaved changes are then lost for good. What is already saved to the other account stays there.',
      discardConfirm: 'Remove for good',
    },
    sessionEnded: {
      text: 'You’re no longer signed in. This plan has changes that aren’t saved to your account yet. Sign in again to save them.',
      remove: 'Remove from this browser…',
      removeTitle: 'Remove “{{name}}” from this browser?',
      removeText:
        'Whatever isn’t saved to your account yet is then lost for good. What is already saved there stays.',
      removeConfirm: 'Remove',
    },
    choosePlan: {
      title: 'Which plan do you want to keep?',
      description:
        'Your account has “{{remote}}”, last saved on {{time}}. This browser has “{{local}}”. The other plan is then lost for good.',
      fallbackName: 'a plan',
      keepBrowser: 'Keep the plan from this browser',
      loadAccount: 'Load the plan from your account',
    },
    chooseVersion: {
      title: 'This plan was changed on another device',
      description:
        'Your account has a newer version of “{{remote}}”, saved on {{time}}. “{{local}}” in this browser has changes that aren’t in your account yet. Which version do you want to keep? The other one is then lost for good.',
      keepBrowser: 'Keep the version from this browser',
      loadAccount: 'Load the version from your account',
    },
    banner: {
      upload: 'Save to account',
      errorText: 'Your plan couldn’t be saved to your account just now. Your changes stay in this browser.',
      retry: 'Try again',
      remoteNewerText:
        'Your plan was changed on another device in the meantime. The newer version from your account is now loaded.',
      dismiss: 'Got it',
    },
  },
} satisfies Messages<typeof de>
