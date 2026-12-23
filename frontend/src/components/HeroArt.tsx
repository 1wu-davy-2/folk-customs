export function HeroArt({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? 'hero-art hero-art-compact' : 'hero-art'} aria-hidden="true">
      <div className="hero-art-glow" />
      <div className="hero-art-ring" />
      <svg viewBox="0 0 270 230" className="melon-svg">
        <g transform="rotate(-7 135 118)">
          <ellipse cx="135" cy="156" rx="94" ry="12" fill="rgba(0,0,0,.18)" />
          <path d="M26 148 A109 109 0 0 1 244 148 Z" fill="#2C7A5B" />
          <path d="M26 148 A109 109 0 0 1 244 148" fill="none" stroke="#1B5A43" strokeWidth="4" />
          <path d="M40 148 A95 95 0 0 1 230 148 Z" fill="#FBF6E9" />
          <path d="M54 148 A81 81 0 0 1 216 148 Z" fill="#E4573C" />
          <path
            d="M62 146 A73 73 0 0 1 208 146"
            fill="none"
            stroke="#F58B6F"
            strokeWidth="5"
            strokeLinecap="round"
            opacity=".55"
          />
          <path
            d="M88 132 C96 104 116 88 138 82"
            fill="none"
            stroke="rgba(255,255,255,.35)"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <g fill="#2B2118">
            <ellipse cx="101" cy="112" rx="3.6" ry="5.4" transform="rotate(-26 101 112)" />
            <ellipse cx="135" cy="94" rx="3.6" ry="5.4" transform="rotate(2 135 94)" />
            <ellipse cx="171" cy="112" rx="3.6" ry="5.4" transform="rotate(26 171 112)" />
            <ellipse cx="116" cy="133" rx="3.6" ry="5.4" transform="rotate(-16 116 133)" />
            <ellipse cx="151" cy="133" rx="3.6" ry="5.4" transform="rotate(16 151 133)" />
            <ellipse cx="134" cy="118" rx="3.4" ry="5" transform="rotate(4 134 118)" />
            <ellipse cx="84" cy="128" rx="3.1" ry="4.6" transform="rotate(-38 84 128)" />
            <ellipse cx="188" cy="128" rx="3.1" ry="4.6" transform="rotate(38 188 128)" />
          </g>
        </g>
      </svg>
      <div className="hero-sticker hero-sticker-round">
        <span>保熟</span>
        <small>GUARANTEED</small>
      </div>
      <div className="hero-sticker hero-sticker-ticket">
        <span>NO. 001</span>
        <strong>今日头瓜</strong>
      </div>
      <span className="hero-spark spark-1">✦</span>
      <span className="hero-spark spark-2">✧</span>
      <span className="hero-spark spark-3">✦</span>
    </div>
  );
}