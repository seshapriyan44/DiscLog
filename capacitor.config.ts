import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.s44.disclog',
  appName: 'DiscLog',
  webDir: 'dist',
  server: {
    // Strictly serve the bundled production frontend from dist/ inside the APK.
    // Never point `url` at the remote website.
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    backgroundColor: '#0B0B0A',
    allowMixedContent: false,
  },
  plugins: {
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true,
    },
    SplashScreen: {
      launchShowDuration: 1600,
      launchAutoHide: true,
      backgroundColor: '#0B0B0A',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: false,
      splashImmersive: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0B0B0A',
      overlaysWebView: false,
    },
    FirebaseAuthentication: {
      // Bridge native Android Google ID tokens into the existing Firebase JS SDK session
      // so auth.currentUser, UID, IndexedDB persistence, and backend Bearer tokens stay unified.
      skipNativeAuth: true,
      providers: ['google.com'],
    },
  },
};

export default config;
