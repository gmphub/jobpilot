/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

// Keep Vite's bundler-specific globals available to TypeScript 7 project builds.
interface ImportMetaEnv {
  readonly DEV: boolean;
  readonly PROD: boolean;
  readonly MODE: string;
  readonly BASE_URL: string;
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_FIREBASE_MEASUREMENT_ID?: string;
}
interface ImportMeta { readonly env: ImportMetaEnv; }

declare module '*?url' {
  const url: string;
  export default url;
}
