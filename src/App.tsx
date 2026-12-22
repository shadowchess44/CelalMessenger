import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthGuard } from "./components/auth/AuthGuard";
import { AppShell } from "./components/layout/AppShell";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ChatsPage } from "./pages/ChatsPage";
import { ChatPage } from "./pages/ChatPage";
import { ProfilePage } from "./pages/ProfilePage";
import { SettingsPage } from "./pages/SettingsPage";
import { useAuthStore } from "./store/authStore";
import { Logo } from "./components/ui/Logo";

const AdminPage = lazy(() => import("./pages/AdminPage"));

export default function App() {
  const init = useAuthStore((state) => state.init);

  useEffect(() => init(), [init]);

  const base = (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "") || "/";

  return (
    <BrowserRouter basename={base}>
      <Routes>
        <Route path="/giris" element={<LoginPage />} />
        <Route path="/kayit" element={<RegisterPage />} />
        <Route element={<AuthGuard />}>
          <Route element={<AppShell />}>
            <Route index element={<ChatsPage />} />
            <Route path="sohbet/:chatId" element={<ChatPage />} />
            <Route path="profil" element={<ProfilePage />} />
            <Route path="ayarlar" element={<SettingsPage />} />
          </Route>
          <Route
            path="yonetim"
            element={
              <Suspense fallback={<div className="flex h-full min-h-screen flex-col items-center justify-center gap-4 bg-canvas"><Logo size={72} /><div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-primary" /></div>}>
                <AdminPage />
              </Suspense>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
