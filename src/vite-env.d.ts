/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare global {
  var QING_IMAGE_BETA_ASSET_BASE: string;
  var QING_AUDIO_ASSET_BASE: string;
  var QING_CINEMATIC_ASSET_BASE: string;
  var qingFirebase: {
    configured: boolean;
    loginWithGoogle: () => Promise<unknown>;
  };
  var google: {
    script: {
      run: unknown;
    };
  };
}

export {};
