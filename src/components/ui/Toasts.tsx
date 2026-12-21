import { useUiStore } from "../../store/uiStore";

export function Toasts() {
  const toasts = useUiStore((state) => state.toasts);
  const dismiss = useUiStore((state) => state.dismiss);

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-3 bottom-20 z-50 flex flex-col items-center gap-2 md:bottom-6 md:left-auto md:right-6 md:items-end"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="panel-in pointer-events-auto min-h-11 w-full max-w-sm border border-line border-l-4 border-l-primary bg-surface px-3.5 py-2.5 text-left shadow-[var(--shadow-float)]"
        >
          <p className="text-[15px] font-semibold text-ink">{toast.title}</p>
          {toast.message && <p className="mt-0.5 text-sm text-muted">{toast.message}</p>}
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action?.onClick();
                dismiss(toast.id);
              }}
              className="mt-2 btn-outline px-3 text-sm"
            >
              {toast.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
