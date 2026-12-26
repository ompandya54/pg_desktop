// Google sign-in for a desktop app: system browser + loopback redirect + PKCE
// (RFC 8252). Returns a Google ID token for `POST /auth/google`.
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";

export const GOOGLE_CLIENT_ID: string = (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined) || "";
/** Google "Desktop app" clients have a secret that is not confidential; PKCE protects the flow. */
const GOOGLE_CLIENT_SECRET: string = (import.meta.env?.VITE_GOOGLE_CLIENT_SECRET as string | undefined) || "";

const base64Url = (arr: Uint8Array) =>
  btoa(String.fromCharCode(...arr)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const verifier = base64Url(bytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

async function runLoopback(buildUrl: (redirectUri: string) => string): Promise<{ params: URLSearchParams; redirectUri: string }> {
  let unlisten: (() => void) | null = null;
  try {
    const port = await api.startOauthListener();
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const query = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Google sign-in timed out. Please try again.")), 180_000);
      void listen<string>("oauth-callback", (event) => {
        clearTimeout(timer);
        resolve(event.payload || "");
      }).then((fn) => {
        unlisten = fn;
      });
    });
    await api.openExternalUrl(buildUrl(redirectUri));
    return { params: new URLSearchParams(await query), redirectUri };
  } finally {
    (unlisten as (() => void) | null)?.();
  }
}

export async function getGoogleIdToken(): Promise<string> {
  if (!GOOGLE_CLIENT_ID) {
    throw new Error("Google sign-in is not configured (VITE_GOOGLE_CLIENT_ID). Use email and password instead.");
  }
  const { verifier, challenge } = await createPkcePair();
  const state = crypto.randomUUID();
  const { params, redirectUri } = await runLoopback((redirect) => {
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", GOOGLE_CLIENT_ID);
    url.searchParams.set("redirect_uri", redirect);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email profile");
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("state", state);
    url.searchParams.set("prompt", "select_account");
    return url.toString();
  });
  if (params.get("state") !== state) throw new Error("Google sign-in could not be verified. Please try again.");
  const code = params.get("code");
  if (!code) throw new Error(params.get("error_description") || "Google sign-in was cancelled.");

  const body = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  });
  if (GOOGLE_CLIENT_SECRET) body.set("client_secret", GOOGLE_CLIENT_SECRET);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const json = (await res.json()) as { id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !json.id_token) throw new Error(json.error_description || json.error || "Google sign-in failed.");
  return json.id_token;
}
