import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { Logo } from "../ui/Logo";

export function AuthGuard() {
  const user = useAuthStore((state) => state.user);
  const status = useAuthStore((state) => state.status);
  const location = useLocation();

  // İlk yüklemede oturum geri yüklenene kadar yönlendirme yapma (başlangıç yarışı).
  if (status === "loading") {
    return (
      <div className="flex h-full min-h-screen flex-col items-center justify-center gap-4 bg-canvas">
        <Logo size={72} />
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-primary" />
      </div>
    );
  }

  if (!user) return <Navigate to="/giris" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}
