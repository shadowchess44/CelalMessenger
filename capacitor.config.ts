import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.celalmesenger.app',
  appName: 'CelalMesenger',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
