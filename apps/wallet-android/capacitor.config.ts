import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.paxeer.wallet',
  appName: 'Paxeer Wallet',
  webDir: 'www',
  server: {
    url: 'https://paxportwallet.com/wallet/',
    allowNavigation: ['paxportwallet.com'],
    androidScheme: 'https',
    cleartext: false,
    errorPath: 'index.html',
  },
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
