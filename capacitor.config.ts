import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.lumina3d.studio',
  appName: 'Lumina3D Studio',
  webDir: 'frontend',
  backgroundColor: '#090A0D',
  server: {
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: [
      'studio.namkhanh3011.workers.dev',
      'namkhanh3011.github.io',
      'github.com',
    ],
  },
  android: {
    backgroundColor: '#090A0D',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: '#090A0D',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#090A0D',
      overlaysWebView: false,
    },
  },
};

export default config;
