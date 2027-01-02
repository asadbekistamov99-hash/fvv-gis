import { AppLocale } from '../types/gis';

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const LOAD_TIMEOUT_MS = 15000;

interface GoogleIdentity {
  initialize(options: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    use_fedcm_for_button?: boolean;
    use_fedcm_for_prompt?: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdentity } };
    /** Set by the Android app: Google refuses to show its sign-in page inside a WebView. */
    FvvAndroid?: { signInWithGoogle(clientId: string): void };
    /** Called by the Android app with a Google ID token, or with null when there is none. */
    fvvGoogleResult?: (credential: string | null, failed: boolean) => void;
  }
}

interface PermissionsPolicyLike {
  allowsFeature?: (feature: string) => boolean;
}

function canUseFedCm(): boolean {
  try {
    if (window.self !== window.top) return false;
    const doc = document as Document & {
      permissionsPolicy?: PermissionsPolicyLike;
      featurePolicy?: PermissionsPolicyLike;
    };
    const policy = doc.permissionsPolicy ?? doc.featurePolicy;
    if (policy?.allowsFeature) {
      return Boolean(policy.allowsFeature('identity-credentials-get'));
    }
    return false;
  } catch {
    return false;
  }
}

let loading: Promise<GoogleIdentity> | null = null;

/** Loads Google's sign-in script, which Google requires to come from its own address. */
export function loadGoogleIdentity(): Promise<GoogleIdentity> {
  loading ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      loading = null;
      script.remove();
      reject(new Error('Google sign-in could not be loaded'));
    };
    const timer = window.setTimeout(fail, LOAD_TIMEOUT_MS);
    script.src = SCRIPT_URL;
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      fail();
    };
    script.onload = () => {
      window.clearTimeout(timer);
      const identity = window.google?.accounts?.id;
      if (identity) resolve(identity);
      else fail();
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function renderGoogleButton(
  identity: GoogleIdentity,
  parent: HTMLElement,
  clientId: string,
  locale: AppLocale,
  onCredential: (credential: string) => void
): void {
  const allowFedCm = canUseFedCm();
  identity.initialize({
    client_id: clientId,
    callback: ({ credential }) => {
      if (credential) onCredential(credential);
    },
    use_fedcm_for_button: allowFedCm,
    use_fedcm_for_prompt: allowFedCm,
  });
  parent.replaceChildren();
  identity.renderButton(parent, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'pill',
    locale,
    width: Math.min(360, Math.max(220, parent.clientWidth)),
  });
}

/** Signs in with an account of the phone. Resolves with null when the user backs out. */
export function requestAndroidCredential(clientId: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    window.fvvGoogleResult = (credential, failed) => {
      delete window.fvvGoogleResult;
      if (failed) reject(new Error('Google sign-in failed on this phone'));
      else resolve(credential);
    };
    window.FvvAndroid?.signInWithGoogle(clientId);
  });
}
