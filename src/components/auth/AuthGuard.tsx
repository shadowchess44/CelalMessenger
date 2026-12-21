import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";

export function AuthGuard() {
  const user = useAuthStore((state) => state.user);
  const status = useAuthStore((state) => state.status);
  const location = useLocation();

  // İlk yüklemede oturum geri yüklenene kadar yönlendirme yapma (başlangıç yarışı).
  if (status === "loading") {
    return (
      <div className="flex h-full min-h-screen items-center justify-center bg-canvas">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-line border-t-primary" />
      </div>
    );
  }

  if (!user) return <Navigate to="/giris" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}
