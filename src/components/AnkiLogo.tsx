export function AnkiLogo({ size = 28 }: { readonly size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id="anki-card-bg" x1="4" y1="2" x2="30" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
        <linearGradient id="anki-star-blue" x1="10" y1="7" x2="26" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="55%" stopColor="#0ea5e9" />
          <stop offset="100%" stopColor="#2563eb" />
        </linearGradient>
      </defs>
      <rect
        x="4"
        y="2"
        width="28"
        height="32"
        rx="7"
        fill="url(#anki-card-bg)"
        stroke="#0ea5e9"
        strokeOpacity="0.35"
        strokeWidth="1.2"
      />
      <path
        d="M18.6 7.8L21.3 13.7L27.7 14.3C28.4 14.4 28.7 15.3 28.1 15.8L23.2 20.1L24.7 26.4C24.9 27.1 24.1 27.7 23.5 27.3L18 24L12.5 27.3C11.9 27.7 11.1 27.1 11.3 26.4L12.8 20.1L7.9 15.8C7.3 15.3 7.6 14.4 8.3 14.3L14.7 13.7L17.4 7.8C17.7 7.1 18.3 7.1 18.6 7.8Z"
        fill="url(#anki-star-blue)"
        stroke="#ffffff"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}
