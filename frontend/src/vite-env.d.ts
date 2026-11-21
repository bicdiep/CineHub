/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  /** 'true' shows the "simulate failed payment" demo switch on the payment page. */
  readonly VITE_PAYMENT_SIMULATION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
