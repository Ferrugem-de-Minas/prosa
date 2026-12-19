/** Xícara de café mineiro com o vapor virando balão de conversa: dois dedos de prosa. */
export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg viewBox="0 0 1024 1024" width={size} height={size} className="logo" aria-hidden="true">
      <defs>
        <linearGradient id="logo-bg" x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#e8875a" />
          <stop offset="1" stopColor="#a8472a" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="228" fill="url(#logo-bg)" />
      <path d="M318 214h388a60 60 0 0 1 60 60v150a60 60 0 0 1-60 60H520l-92 74v-74H318a60 60 0 0 1-60-60V274a60 60 0 0 1 60-60z" fill="#fff6ec" />
      <circle cx="420" cy="349" r="30" fill="#c2593a" />
      <circle cx="512" cy="349" r="30" fill="#c2593a" />
      <circle cx="604" cy="349" r="30" fill="#c2593a" />
      <path d="M238 610h452v34c0 112-91 190-226 190s-226-78-226-190z" fill="#fff6ec" />
      <path d="M690 640h34a74 74 0 0 1 0 148h-60" fill="none" stroke="#fff6ec" strokeWidth="44" strokeLinecap="round" />
      <path d="M210 868h500" stroke="#3a1a10" strokeOpacity="0.35" strokeWidth="34" strokeLinecap="round" />
    </svg>
  );
}
