/** 运动插画：活动圆环 + 路线点，用于空状态与引导 */
export default function ContourArt({ className = '' }: { className?: string }) {
  return (
    <svg
      className={`contour-art${className ? ` ${className}` : ''}`}
      viewBox="0 0 210 120"
      role="presentation"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="ringBlue" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#64d2ff" />
          <stop offset="1" stopColor="#0a84ff" />
        </linearGradient>
        <linearGradient id="ringPink" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff6482" />
          <stop offset="1" stopColor="#ff375f" />
        </linearGradient>
        <linearGradient id="ringGreen" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#a3e635" />
          <stop offset="1" stopColor="#30d158" />
        </linearGradient>
      </defs>
      <g transform="translate(62 60)" fill="none" strokeLinecap="round">
        <circle r="44" stroke="var(--border)" strokeWidth="9" />
        <circle r="44" stroke="url(#ringBlue)" strokeWidth="9" strokeDasharray="215 277" transform="rotate(-90)" />
        <circle r="31" stroke="var(--border)" strokeWidth="9" />
        <circle r="31" stroke="url(#ringPink)" strokeWidth="9" strokeDasharray="142 195" transform="rotate(-90)" />
        <circle r="18" stroke="var(--border)" strokeWidth="9" />
        <circle r="18" stroke="url(#ringGreen)" strokeWidth="9" strokeDasharray="82 113" transform="rotate(-90)" />
      </g>
      <path
        d="M120 92 C136 84 144 70 158 62"
        fill="none"
        stroke="url(#ringBlue)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeDasharray="1 8"
      />
      <circle cx="164" cy="44" r="10" fill="#0a84ff" stroke="#ffffff" strokeWidth="2.5" />
      <circle cx="164" cy="44" r="3" fill="#ffffff" />
    </svg>
  );
}
