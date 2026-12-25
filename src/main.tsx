import { syncWords } from "@/lib/words";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { toast } from "sonner";
import "./index.css";
import { API_BASE } from "@/lib/apiBase";
import { readStale, writeStale } from "@/lib/staleCache";

// Attach the session token to every API call from one place, so the ~15 call
// sites across the app stay plain `fetch`. A 401 means the session is gone:
// clear it and bounce to the login screen.
if (typeof window !== "undefined") {
  let lastFresh = Date.now();
  // Calls are numbered as they leave. An answer to a call that left before the signal went says nothing about now: it once
  // cleared the "Offline" line while the phone was still offline. The same the other way round for a late failure.
  let calls = 0, failed = 0, answered = 0;
  const nativeFetch = window.fetch.bind(window);
  // One read lost while the rest came through must not leave the line up: once the centre answers, the screen reads again.
  let waiting = 0;
  const readAgain = () => {
    clearTimeout(waiting);
    waiting = window.setTimeout(() => {
      nativeFetch(`${API_BASE}/health`, { cache: "no-store" }).then((r) => { if (r.ok) window.dispatchEvent(new Event("focus")); else readAgain(); }).catch(readAgain);
    }, 10000);
  };
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const isApiCall = url.includes("/api/");
    const token = localStorage.getItem("authToken");
    if (isApiCall && token && !url.includes("/api/auth/login")) {
      init = { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } };
    }
    const method = (init.method || (typeof input === "object" && "method" in input ? input.method : "GET") || "GET").toUpperCase();
    const cacheable = isApiCall && method === "GET" && !/\/api\/(health|client-errors|auth)/.test(url);
    const call = ++calls, left = Date.now();
    let res: Response;
    try {
      res = await nativeFetch(input, init);
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError" || !isApiCall) throw err;
      // No signal (#931): a read keeps the last good answer on screen, marked stale, so a lost connection never reads as an empty centre.
      if (cacheable) {
        const hit = readStale(url);
        if (call > answered) { failed = calls; readAgain(); window.dispatchEvent(new CustomEvent("stale-data", { detail: hit?.at ?? lastFresh })); }
        if (hit) {
          return new Response(hit.body, { status: 200, headers: { "Content-Type": "application/json" } });
        }
        throw err;
      }
      // A write that never left the phone: one visible message, not a hidden "Failed to fetch" per attempt.
      if (method !== "GET") {
        const why = "No signal, so nothing was saved. Try again when the connection is back.";
        // The app's own error report is a write too; nobody asked for it to be saved.
        if (!url.includes("/api/client-errors")) toast.error(why, { id: "not-saved", duration: 10000 });
        return new Response(JSON.stringify({ error: why, message: why }), { status: 503, headers: { "Content-Type": "application/json" } });
      }
      throw err;
    }
    if (cacheable && res.ok) {
      answered = Math.max(answered, call);
      if (call > failed) { lastFresh = left; window.dispatchEvent(new Event("fresh-data")); }
      // Answers only: a PDF kept as text came back as a blank sheet.
      if (res.headers.get("Content-Type")?.includes("json")) res.clone().text().then((body) => writeStale(url, body)).catch(() => {});
    }
    if (isApiCall && res.status === 401 && window.location.pathname !== "/login") {
      // A save refused only because the sign-in expired is kept for this tab and sent again once the same person signs back in (#1073).
      // Other reads on the screen 401 in the same moment; they must not overwrite the kept save.
      try {
        const kept = JSON.parse(sessionStorage.getItem("signedOut") || "null");
        const user = localStorage.getItem("authUser") ?? kept?.user;
        const back = location.pathname + location.search;
        // The app's own error report is a write too, and must not take the place of the person's save.
        if (method !== "GET" && typeof init.body === "string" && !url.includes("/api/client-errors")) sessionStorage.setItem("signedOut", JSON.stringify({ url, method, body: init.body, user, back }));
        else if (!kept) sessionStorage.setItem("signedOut", JSON.stringify({ user, back }));
      } catch { /* private mode: plain sign-in */ }
      localStorage.removeItem("authToken");
      localStorage.removeItem("authRole");
      localStorage.removeItem("authUser");
      window.location.assign("/login");
    }
    // The server counts calls per address; past the limit every screen would show an empty centre, with no word why (#578).
    if (isApiCall && res.status === 429 && (init.method || "GET").toUpperCase() === "GET") toast.error("Too many requests at once. Wait a minute and it comes back.", { id: "too-many", duration: 10000 });
    // A save shows the server's words or guesses its own ("That time has just gone"): a refused save gets the true one (#853).
    if (isApiCall && res.status === 429 && (init.method || "GET").toUpperCase() !== "GET") {
      const wait = Number(res.headers.get("Retry-After")) || 0;
      const why = `Too many changes at once, so this was not saved. ${wait ? `Try again in ${wait} second${wait === 1 ? "" : "s"}` : "Wait a minute and try again"}.`;
      return new Response(JSON.stringify({ error: why, message: why }), { status: 429, headers: { "Content-Type": "application/json" } });
    }
    // Time off changes what is wrong with the day, wherever it was saved (#188).
    if (isApiCall && res.ok && /\/api\/(timeoff|holidays)/.test(url) && (init.method || "GET").toUpperCase() !== "GET") {
      window.dispatchEvent(new Event("timeoff-changed"));
    }
    // A list behind the card must not keep the old name or "no diet" after a save (walk of 24 Dec).
    if (isApiCall && res.ok && method !== "GET" && /\/api\/(patients|diet)/.test(url)) window.dispatchEvent(new Event("patients-changed"));
    return res;
  };
}

void syncWords();
createRoot(document.getElementById("root")!).render(<App />);

if (typeof window !== "undefined") {
  // Signal back: start clean, but never over a sheet being filled in, which a reload would empty. The day is read
  // again under it, as on coming back to the app. And never before the centre answers: a reload with no server is a dead page.
  const signalBack = async () => {
    if (window.location.pathname === "/login" || !(await fetch(`${API_BASE}/health`, { cache: "no-store" }).then((r) => r.ok).catch(() => false))) return;
    if (document.querySelector("[role=dialog], input:focus, textarea:focus")) window.dispatchEvent(new Event("focus"));
    else location.reload();
  };
  window.addEventListener("online", signalBack);
  let failCount = 0;
  const extractMessage = (val: unknown): string => {
    if (typeof val === "string") return val;
    if (typeof val === "object" && val !== null) {
      const v = val as { message?: unknown; name?: unknown };
      const m = v.message ?? v.name ?? "";
      return String(m || "");
    }
    return "";
  };
  const isBenignAbort = (val: unknown) => {
    try {
      const s = extractMessage(val);
      // A read with no signal: the line at the top already says so.
      if (/^(Failed to fetch|Load failed|NetworkError)/.test(s)) return true;
      return s.includes("AbortError") || s.includes("ERR_ABORTED") || s.includes("The operation was aborted");
    } catch {
      return false;
    }
  };
  const reportClientError = (payload: Record<string, unknown>) => {
    try {
      fetch(`${API_BASE}/client-errors`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    } catch (e) { void e; }
  };
  window.addEventListener("error", (e) => {
    const val = e.error || e.message || "";
    if (isBenignAbort(val)) return;
    const msg = extractMessage(val) || "Unexpected error";
    toast.error(String(msg).slice(0, 200));
    const nav = navigator as Navigator & { connection?: { effectiveType?: string } };
    reportClientError({
      message: String(msg),
      url: location.href,
      user_agent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language,
      online: navigator.onLine,
      connection: nav.connection?.effectiveType,
      screen: { width: screen?.width, height: screen?.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      time: new Date().toISOString(),
      kind: "error",
    });
  });
  window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const val = e.reason;
    if (isBenignAbort(val)) return;
    const msg = extractMessage(val) || "Unexpected error";
    toast.error(String(msg).slice(0, 200));
    const nav = navigator as Navigator & { connection?: { effectiveType?: string } };
    reportClientError({
      message: String(msg),
      url: location.href,
      user_agent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language,
      online: navigator.onLine,
      connection: nav.connection?.effectiveType,
      screen: { width: screen?.width, height: screen?.height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      time: new Date().toISOString(),
      kind: "unhandledrejection",
    });
  });
  const check = async () => {
    if (document.visibilityState === "hidden") return;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${API_BASE}/health`, { cache: "no-store", signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) { failCount++; return; }
      const wasDown = failCount >= 3;
      failCount = 0;
      if (wasDown) void signalBack();
    } catch {
      failCount++;
    }
  };
  setInterval(check, 150000);
}
