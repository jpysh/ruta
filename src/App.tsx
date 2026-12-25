import { ConfirmHost } from "@/components/ConfirmSheet";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Component, useEffect, useState, type ReactNode } from "react";
import { Btn, Callout } from "@/components/kit";
import { DemoBanner } from "@/components/DemoBanner";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import LinkView from "./pages/LinkView";
import Login from "./pages/Login";
import AdminDashboard from "./pages/AdminDashboard";
import NotFound from "./pages/NotFound";
import SetupWizard from "./pages/SetupWizard";
import MakeItMine from "./pages/MakeItMine";
import { API_BASE } from "@/lib/apiBase";


const ProtectedRoute = ({ children }: { children: JSX.Element }) => {
  // Presence of a token only decides which screen renders; the server verifies
  // it on every request, so a forged localStorage entry gets 401s and nothing else.
  const token = typeof window !== "undefined" ? localStorage.getItem("authToken") : null;
  if (!token) {
    return <Navigate to="/login" replace />;
  }
  return children;
};

/** A screen that throws says so, in place of a white page (25 Dec 2026). */
class ScreenStopped extends Component<{ children: ReactNode }, { stopped: boolean }> {
  state = { stopped: false };
  static getDerivedStateFromError() { return { stopped: true }; }
  componentDidCatch(error: Error) {
    // A private link has no sign-in: the report is refused, and that refusal sends the guest to the admin's login.
    if (location.pathname.startsWith("/l/")) return;
    fetch(`${API_BASE}/client-errors`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: error.message, url: location.href, user_agent: navigator.userAgent, time: new Date().toISOString(), kind: "error" }) }).catch(() => {});
  }
  render() {
    if (!this.state.stopped) return this.props.children;
    const link = location.pathname.startsWith("/l/");
    return (
      <div className="p-4">
        <Callout tone="alert" title="This screen stopped" actions={<Btn kind="primary" onClick={() => (link ? window.location.reload() : window.location.assign("/"))}>{link ? "Open this page again" : "Open the day again"}</Btn>}>What was saved is safe.</Callout>
      </div>
    );
  }
}

const App = () => {
  const [serverOk, setServerOk] = useState(true);
  const [isOnline, setIsOnline] = useState(true);
  const [staleAt, setStaleAt] = useState<number | null>(null);

  useEffect(() => {
    const stale = (e: Event) => setStaleAt((e as CustomEvent<number>).detail);
    const fresh = () => setStaleAt(null);
    window.addEventListener("stale-data", stale);
    window.addEventListener("fresh-data", fresh);
    return () => { window.removeEventListener("stale-data", stale); window.removeEventListener("fresh-data", fresh); };
  }, []);


  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    let cancel = false;
    const ping = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${API_BASE}/health`, { cache: "no-store", signal: controller.signal });
        let ok = res.ok;
        const j = await res.clone().json().catch(() => null as unknown);
        ok = j ? !!(j as { ok?: boolean }).ok : ok;
        if (!cancel) {
          setServerOk(ok);
        }
      } catch (e) {
        if ((e as { name?: string })?.name === 'AbortError') return;
        if (!cancel) setServerOk(false);
      } finally {
        clearTimeout(timer);
      }
    };
    ping();
    const intervalMs = serverOk ? 240000 : 15000;
    const id = setInterval(ping, intervalMs);
    return () => {
      cancel = true;
      clearInterval(id);
    };
  }, [serverOk]);


  return (
    <>
        <Sonner />
        <ConfirmHost />
        <div className="min-h-screen flex flex-col">
          {(!serverOk || staleAt) && (
            <div className="px-3 py-2 sticky top-0 z-50 bg-background">
              <Callout tone="alert" title={staleAt ? "No signal" : isOnline ? "Changes may not save" : "You are offline"}>
                {!staleAt && (isOnline ? "The centre's database is not answering." : "Check your phone's connection.")}
                {staleAt && `Offline, showing as of ${new Date(staleAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}. Nothing you see is lost.`}
              </Callout>
            </div>
          )}
          <BrowserRouter>
            <DemoBanner />
            <ScreenStopped>
            <Routes>
              <Route path="/" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/login" element={<Login />} />
              <Route path="/l/:token" element={<LinkView />} />
              <Route path="/setup" element={<ProtectedRoute><SetupWizard /></ProtectedRoute>} />
              <Route path="/setup/mine" element={<ProtectedRoute><MakeItMine /></ProtectedRoute>} />
              <Route path="/:username/schedule" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/staff" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/rooms" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/therapies" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/diet" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/timeoff" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/team" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/log" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/events" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/patients" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/guestrooms" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/:username/settings" element={<ProtectedRoute><AdminDashboard /></ProtectedRoute>} />
              <Route path="/admin/dashboard/*" element={<Navigate to="/admin/schedule" replace />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
            </ScreenStopped>
          </BrowserRouter>
        </div>
    </>
  );
};

export default App;
