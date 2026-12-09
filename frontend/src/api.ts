import { storage } from "@/src/utils/storage";

export const BASE = process.env.EXPO_PUBLIC_BACKEND_URL || "http://localhost:8000";
const TOKEN_KEY = "auth_token";

let memToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function getToken(): Promise<string | null> {
  if (memToken) return memToken;
  memToken = (await storage.secureGet(TOKEN_KEY, null)) as string | null;
  return memToken;
}

export async function setToken(token: string | null) {
  memToken = token;
  if (token) await storage.secureSet(TOKEN_KEY, token);
  else await storage.secureRemove(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = await getToken();
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError("No internet connection. Please check your network.", 0);
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const d = data?.detail;
    const msg = typeof d === "string" ? d : Array.isArray(d) ? d.map((x: any) => x.msg?.replace("Value error, ", "")).join(", ") : `Request failed (${res.status})`;
    if (res.status === 401 && token) onUnauthorized?.();
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

/** Authenticated URL usable by <Image>, browser and invoice links on every runtime. */
export function authUrl(path: string, token: string | null) {
  const p = path.startsWith("/api") ? path : `/api${path}`;
  return `${BASE}${p}${p.includes("?") ? "&" : "?"}token=${encodeURIComponent(token ?? "")}`;
}

export const inr = (n: number | null | undefined) =>
  `₹${Math.round(Number(n || 0)).toLocaleString("en-IN")}`;

export function timeAgo(iso?: string | null) {
  if (!iso) return "";
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
