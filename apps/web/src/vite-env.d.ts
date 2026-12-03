/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional Cesium ion token: public, domain- and quota-restricted. Never put server secrets in VITE_ vars. */
  readonly VITE_CESIUM_ION_TOKEN?: string;
}
