/**
 * Capa de ambiente fija detras de toda la app: antes cada pagina era blanco
 * liso (#FDF8FF) sin ninguna textura. Son solo degradados y una linea
 * botanica, nunca compiten con el contenido real por encima.
 */
export function AmbientBackground() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div
        className="absolute -right-24 -top-32 h-[38rem] w-[38rem] rounded-full"
        style={{ background: "radial-gradient(circle, rgba(222,196,240,0.95) 0%, rgba(222,196,240,0) 60%)" }}
      />
      <div
        className="absolute -left-32 top-[34%] h-[42rem] w-[42rem] rounded-full"
        style={{ background: "radial-gradient(circle, rgba(249,206,222,0.85) 0%, rgba(249,206,222,0) 60%)" }}
      />
      <div
        className="absolute -bottom-40 right-[6%] h-[34rem] w-[34rem] rounded-full"
        style={{ background: "radial-gradient(circle, rgba(90,63,115,0.16) 0%, rgba(90,63,115,0) 62%)" }}
      />
      <svg
        viewBox="0 0 420 640"
        className="absolute -bottom-16 -right-12 h-[36rem] w-[36rem] text-[#5A3F73] opacity-[0.09] md:h-[42rem] md:w-[42rem]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      >
        <path d="M210,610 C232,528 178,466 212,384 C244,304 188,244 216,162 C232,112 204,72 210,40" />
        <g>
          <path d="M210,520 C240,508 268,514 288,536 C262,548 232,544 210,520 Z" />
          <path d="M208,430 C176,422 150,430 132,454 C160,464 190,458 208,430 Z" />
          <path d="M213,340 C245,330 272,338 290,360 C262,370 234,364 213,340 Z" />
          <path d="M210,250 C178,242 152,250 134,272 C162,282 190,276 210,250 Z" />
          <path d="M212,170 C238,160 262,166 278,186 C254,196 230,192 212,170 Z" />
        </g>
        <g transform="translate(210,40)">
          <path d="M0,0 C10,-18 6,-36 0,-48 C-6,-36 -10,-18 0,0 Z" />
          <path d="M0,0 C18,-8 34,-18 42,-34 C24,-30 8,-18 0,0 Z" />
          <path d="M0,0 C-18,-8 -34,-18 -42,-34 C-24,-30 -8,-18 0,0 Z" />
          <path d="M0,0 C16,6 28,18 32,34 C14,28 4,16 0,0 Z" />
          <path d="M0,0 C-16,6 -28,18 -32,34 C-14,28 -4,16 0,0 Z" />
          <circle cx="0" cy="-2" r="7" />
        </g>
      </svg>
    </div>
  );
}
