/** 等高线插画：用于空状态与引导，呼应户外地图视觉 */
export default function ContourArt({ className = '' }: { className?: string }) {
  return (
    <svg
      className={`contour-art${className ? ` ${className}` : ''}`}
      viewBox="0 0 220 120"
      role="presentation"
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
        <path d="M8 84 C34 62 52 92 78 72 C102 54 118 82 142 64 C164 48 186 66 212 48" opacity=".55" />
        <path d="M4 98 C38 76 62 104 92 84 C116 68 136 92 160 76 C180 62 198 76 216 64" opacity=".35" />
        <path d="M28 58 C50 42 68 64 90 50 C108 38 124 56 144 44 C160 34 174 44 190 34" opacity=".3" />
        <path d="M52 36 C68 26 82 42 100 32 C114 24 126 36 140 28" opacity=".22" />
        <path d="M150 96 C168 86 184 98 204 88" opacity=".22" />
      </g>
      <g>
        <circle cx="74" cy="66" r="3.2" fill="currentColor" opacity=".85" />
        <circle cx="142" cy="56" r="3.2" fill="currentColor" opacity=".85" />
        <path
          d="M74 66 C96 58 118 62 142 56"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeDasharray="4 4"
          opacity=".65"
        />
        <path d="M142 47 l5 9 h-10 z" fill="currentColor" opacity=".75" />
      </g>
    </svg>
  );
}
