// Alpine valley shared by the brand specimen and leave balance card.
export function Landscape() {
  return (
    <svg
      aria-hidden
      className="absolute inset-y-0 right-[min(0px,calc(30%_-_126px))] h-full w-[max(100%,420px)]"
      viewBox="0 0 480 240"
      preserveAspectRatio="xMaxYMid slice"
    >
      <defs>
        <linearGradient id="sky" x2="0.2" y2="1">
          <stop stopColor="#409f98" />
          <stop offset=".56" stopColor="#a7dcc6" />
          <stop offset="1" stopColor="#f0dda2" />
        </linearGradient>
        <radialGradient id="sunlight" cx=".8" cy=".3" r=".35">
          <stop stopColor="#fff2c4" stopOpacity=".8" />
          <stop offset="1" stopColor="#ffe7ad" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="shade">
          <stop stopColor="#053e3c" />
          <stop offset=".44" stopColor="#054441" stopOpacity=".94" />
          <stop offset=".77" stopColor="#07534e" stopOpacity="0" />
        </linearGradient>
        <path id="pine" d="M0 0 -3 13 -1.8 12 -5 21 -3 20 -6 30 -1 29 -1 34 1 34 1 29 6 30 3 20 5 21 1.8 12 3 13Z" />
        <g id="grove">
          {[0.6, 0.85, 0.59, 1.15, 0.75, 0.54, 0.92, 0.71, 1.24, 0.8, 0.64, 1].map((height, i) => (
            <use key={i} href="#pine" transform={`translate(${i * 7} ${-34 * height - i * 3}) scale(${height})`} />
          ))}
        </g>
      </defs>
      <path fill="url(#sky)" d="M0 0h480v240H0z" />
      <path fill="url(#sunlight)" d="M0 0h480v240H0z" />
      <circle cx="387" cy="73" r="36" fill="#ffecb8" />
      <path
        className="hidden @min-[340px]:block group-[.leave]:@max-[445px]:hidden"
        fill="none"
        stroke="#1d625c"
        strokeWidth="1.7"
        strokeLinecap="round"
        d="M286 60q5-2 10 3 2-6 9-6m9-14q5-1 8 3 3-5 8-5m-12 29q4-1 7 2 2-4 6-4"
      />
      <path fill="#76b7a5" d="M0 123 254 84 278 90 306 106 335 113 368 102 391 93 407 96 442 80 480 67V240H0Z" />
      <path fill="#47968c" d="M0 96 170 82 247 96 284 111 327 119 352 128 381 121 410 109 435 103 480 84V240H0Z" />
      <path fill="#287a73" d="M0 103 140 85 213 93 260 109 300 130 342 141 373 136 405 128 423 117 480 105V240H0Z" />
      <path fill="#78bfae" d="M304 141h102l-71 60h-70l63-40-9-7 36-6Z" />
      <path fill="#14625e" d="M0 83 132 107 186 112 217 120 266 139 325 147 302 150 330 154 297 164 268 201H0Z" />
      <path fill="#0f514e" d="M0 132 167 147 196 144 226 153 250 165 297 172 231 214 0 220Z" />
      <g fill="#10534e">
        <use href="#grove" transform="translate(338 178) scale(.68)" />
        <use href="#grove" transform="translate(390 157) scale(.84)" />
        <use href="#grove" transform="translate(445 134)" />
        <path d="M285 192 344 164 386 148 426 132 480 112V240H285Z" />
      </g>
      <g fill="#073f40">
        <use href="#grove" transform="translate(255 219) scale(.9)" />
        <use href="#grove" transform="translate(323 188)" />
        <use href="#grove" transform="translate(398 164) scale(1.45)" />
        <path d="M0 170 109 174 199 210 261 195 336 171 387 154 420 137 480 114V240H0Z" />
      </g>
      <path fill="#043536" d="M0 240V195Q127 174 252 199T480 156V240Z" />
      <path fill="url(#shade)" d="M0 0h480v240H0z" />
    </svg>
  );
}
