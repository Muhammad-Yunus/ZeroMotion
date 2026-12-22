export function StudioLogo({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="ZeroMotion logo"
      className="shrink-0"
    >
      <defs>
        <linearGradient id="zm-logo-grad" x1="2" y1="6" x2="38" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#EC4899" />
          <stop offset="55%" stopColor="#A855F7" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      {/* Dynamic motion speed lines */}
      <rect x="3" y="13" width="8" height="2.4" rx="1.2" fill="url(#zm-logo-grad)" opacity="0.55" />
      <rect x="1" y="18.8" width="11" height="2.6" rx="1.3" fill="url(#zm-logo-grad)" opacity="0.82" />
      <rect x="4" y="24.6" width="7" height="2.4" rx="1.2" fill="url(#zm-logo-grad)" opacity="0.5" />
      {/* Forward kinetic play emblem */}
      <path
        d="M15 9.2C15 7.45 16.92 6.38 18.41 7.29L35.42 17.78C36.86 18.67 36.86 20.76 35.42 21.65L18.41 32.14C16.92 33.05 15 31.98 15 30.23V9.2Z"
        fill="url(#zm-logo-grad)"
      />
      <path
        d="M20.5 15.2L28.5 20L20.5 24.8V15.2Z"
        fill="white"
        fillOpacity="0.9"
      />
    </svg>
  );
}
