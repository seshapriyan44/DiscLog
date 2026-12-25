export function friendlyAuthError(error: unknown): string {
  const code =
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';
  const message =
    error instanceof Error
      ? error.message
      : error &&
          typeof error === 'object' &&
          'message' in error &&
          typeof (error as { message: unknown }).message === 'string'
        ? (error as { message: string }).message
        : '';
  const lowerCode = code.toLowerCase();
  const lowerMsg = message.toLowerCase();

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in was canceled before completion.';
    case 'auth/popup-blocked':
      return 'Browser blocked the sign-in popup. Please allow popups for this site and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Sign in with email and password instead to keep your existing data.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email or password is incorrect.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled on the Firebase project.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/network-request-failed':
      return 'Network error while signing in. Check your internet connection and try again.';
    default:
      break;
  }

  // Native Android Google Sign-In (Credential Manager / Google Play services) error mappings
  if (
    lowerMsg.includes('cancel') ||
    lowerCode.includes('cancel') ||
    lowerCode === '12501' ||
    lowerMsg.includes('12501') ||
    lowerMsg.includes('reauth failed')
  ) {
    return 'Sign-in was canceled before completion.';
  }
  if (
    lowerMsg.includes('nocredentialexception') ||
    lowerMsg.includes('no credentials available') ||
    lowerMsg.includes('no google account')
  ) {
    return 'No Google account is available on this device. Add a Google account in Android Settings and try again.';
  }
  if (
    lowerMsg.includes('default_web_client_id') ||
    lowerMsg.includes('developer_error') ||
    lowerCode === '12500' ||
    lowerMsg.includes('12500') ||
    /\bcode[:=\s]+10\b/.test(lowerMsg) ||
    lowerCode === '10'
  ) {
    return 'Google Sign-In is not configured for this APK yet. Verify the Android SHA-1 fingerprint and google-services.json in Firebase Console.';
  }
  if (lowerMsg.includes('missing') && lowerMsg.includes('id token')) {
    return 'Google did not return an ID token. Please try again.';
  }
  if (
    lowerMsg.includes('network') ||
    lowerMsg.includes('offline') ||
    lowerMsg.includes('connection')
  ) {
    return 'Network error while signing in. Check your internet connection and try again.';
  }

  return message || 'Unable to sign in right now.';
}
