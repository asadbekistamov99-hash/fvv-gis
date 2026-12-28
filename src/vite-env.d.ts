/// <reference types="vite/client" />

declare const __GMP_FALLBACK_KEY__: string | undefined;

interface Window {
  fvvHandleBack?: () => boolean;
}
