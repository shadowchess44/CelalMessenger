import { gradientFor } from "../../lib/avatars";

interface AvatarProps {
  emoji: string;
  bg: string;
  size?: "sm" | "md" | "lg" | "xl";
  ring?: boolean;
}

const SIZES: Record<NonNullable<AvatarProps["size"]>, string> = {
  sm: "h-11 w-11 text-lg",
  md: "h-12 w-12 text-xl",
  lg: "h-16 w-16 text-3xl",
  xl: "h-24 w-24 text-4xl",
};

export function Avatar({ emoji, bg, size = "md", ring = false }: AvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={[
        "flex shrink-0 select-none items-center justify-center border border-line rounded-full",
        SIZES[size],
        ring ? "ring-2 ring-primary ring-offset-2 ring-offset-surface" : "",
      ].join(" ")}
      style={{ background: gradientFor(bg) }}
    >
      <span className="leading-none drop-shadow-sm">{emoji}</span>
    </span>
  );
}
