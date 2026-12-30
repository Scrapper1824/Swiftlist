import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { Fox } from "./components/Fox";
import { AuthProvider, useAuth } from "./lib/auth";
import { ForgotPage, LoginPage, ResetPage, SetupPage, SignupPage } from "./pages/Auth";
import { AdminPage } from "./pages/Admin";
import { CopyrightPage, PrivacyPage, TermsPage } from "./pages/Legal";
import { ListPage } from "./pages/ListPage";
import { ListsPage } from "./pages/Lists";
import { LandingPage, NotFoundPage, SettingsPage } from "./pages/Misc";
import { SharedPage } from "./pages/SharedPage";
import "./styles.css";

function SetupGate({ children }: { children: ReactNode }) {
  const { needsSetup, loading } = useAuth();
  const loc = useLocation();
  if (!loading && needsSetup && loc.pathname !== "/setup") return <Navigate to="/setup" replace />;
  return <>{children}</>;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) {
    return <div className="grid min-h-dvh place-items-center bg-canvas"><Fox size={48} perk /></div>;
  }
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return <>{children}</>;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <SetupGate>
        <Routes>
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/invite/:token" element={<SignupPage />} />
          <Route path="/forgot" element={<ForgotPage />} />
          <Route path="/reset/:token" element={<ResetPage />} />
          <Route path="/s/:token" element={<SharedPage />} />
          <Route path="/lists" element={<RequireAuth><ListsPage /></RequireAuth>} />
          <Route path="/lists/:id" element={<RequireAuth><ListPage /></RequireAuth>} />
          <Route path="/settings" element={<RequireAuth><SettingsPage /></RequireAuth>} />
          <Route path="/admin" element={<RequireAuth><AdminPage /></RequireAuth>} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/copyright" element={<CopyrightPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </SetupGate>
        <Toaster position="bottom-center" gap={8} toastOptions={{ className: "sl-toast" }} />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
