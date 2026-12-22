interface LogoProps {
  size?: number;
  className?: string;
  /** Yuvarlak köşeli zemin. Maskelenmiş alanlarda kapatılabilir. */
  rounded?: boolean;
}

// Uygulama logosu: koyu antrasit zemin, adaçayı yeşili kalkan, koyu yeşil konuşma balonu.
export function Logo({ size = 32, className = "", rounded = true }: LogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 512 512"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="512" height="512" rx={rounded ? 112 : 0} fill="#273338" />
      <path
        d="M256 80 L414 138 V266 C414 356 344 416 256 440 C168 416 98 356 98 266 V138 Z"
        fill="#9CB080"
      />
      <rect x="158" y="164" width="196" height="144" rx="52" fill="#2B5748" />
      <path d="M198 296 L172 362 L242 306 Z" fill="#2B5748" />
    </svg>
  );
}
