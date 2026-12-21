import { THEMES } from "../../themes/themes";
import { useThemeStore } from "../../store/themeStore";
import { Icon } from "../ui/Icon";

export function ThemePicker() {
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {THEMES.map((item) => {
        const active = item.id === theme;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setTheme(item.id)}
            aria-pressed={active}
            className={[
              "min-h-11 border p-2.5 text-left transition-colors",
              active ? "border-primary bg-primary/5" : "border-line hover:border-muted",
            ].join(" ")}
          >
            <div className="flex gap-1" aria-hidden="true">
              {[item.swatch.bg, item.swatch.surface, item.swatch.text, item.swatch.primary].map(
                (color) => (
                  <span
                    key={color}
                    className="h-5 flex-1 border border-line"
                    style={{ backgroundColor: color }}
                  />
                ),
              )}
            </div>
            <div className="mt-2 flex items-center justify-between gap-1">
              <span className="truncate text-sm font-medium">{item.label}</span>
              {active && <Icon name="check" size={16} className="shrink-0 text-primary" />}
            </div>
          </button>
        );
      })}
    </div>
  );
}
