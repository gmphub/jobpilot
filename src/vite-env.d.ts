/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

// Keep Vite's bundler-specific globals available to TypeScript 7 project builds.
interface ImportMetaEnv {
  readonly [key: string]: string | boolean | undefined;
  readonly DEV: boolean;
  readonly PROD: boolean;
  readonly MODE: string;
  readonly BASE_URL: string;
}
interface ImportMeta { readonly env: ImportMetaEnv; }

declare module '*?url' {
  const url: string;
  export default url;
}
