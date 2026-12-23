// Texto de arriba de la página de Patrones. UNA sola fuente: lo usa la página (React) y también la pantalla inicial que
// vite.config.ts pinta desde el HTML, antes de que llegue el JavaScript (así el título y lo que incluye se ven al instante).
export const PATRONES_HERO = {
  headline: "Deja de pronunciar el inglés como se escribe.",
  subtitle:
    "45 patrones explicados en español, con la pronunciación escrita. Paso a paso, desde cero.",
  bonusTitle: "🎁 Hoy recibes el PDF + 3 BONOS GRATIS",
  bonusItems: [
    "Ebook PDF «Patrones Especiales»: 45 patrones",
    "Bono 1: 1,000 palabras con pronunciación y audios",
    "Bono 2: Estructuras gramaticales desde cero",
    "Bono 3: Examen de 98 preguntas con respuestas",
  ],
  bonusNote: "Pago único · Sin suscripciones · Descarga inmediata",
} as const;

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Pantalla de carga de Patrones: UNA sola maqueta para el HTML inicial (vite.config.ts) y para la espera de React
 * (PageFallback en App.tsx). Si se separan, el texto aparece y luego se borra: queda la portada sola sobre blanco.
 * Las medidas copian la página real en celular (portada y=48, título y=491) para que nada salte al llegar.
 */
export const patronesShellHtml = (imgAttrs: string) =>
  `<style>` +
  `#app-shell .ps{padding:48px 16px 32px;line-height:1.5}` +
  `#app-shell .ps-top{position:absolute;top:0;left:0;right:0;height:36px;background:#26a69a}` +
  `#app-shell .ps .box{margin:0;max-width:none;aspect-ratio:1/1;overflow:hidden;border-radius:16px;background:#f1f5f9}` +
  `#app-shell .ps .box img{width:100%;height:auto;display:block}` +
  `#app-shell .ps-th{display:flex;gap:8px;margin:12px 0 24px}#app-shell .ps-th i{width:64px;height:64px;border-radius:12px;background:#f1f5f9}` +
  `#app-shell .ps-h{font-size:24px;line-height:30px;font-weight:800;margin:0 0 8px}` +
  `#app-shell .ps-s{font-size:16px;line-height:24px;color:#64748b;margin:0 0 16px}` +
  `#app-shell .ps-st{color:#fbbf24;font-size:18px;line-height:20px;letter-spacing:1px;margin:0 0 16px}` +
  `#app-shell .ps-b{border:2px solid #facc15;background:#fefce8;border-radius:16px;padding:16px}` +
  `#app-shell .ps-b ul{list-style:none;margin:0;padding:0;font-size:14px;line-height:22px}` +
  `#app-shell .ps-b p{text-align:center;margin:0}` +
  `@media(min-width:1024px){#app-shell .ps{display:grid;grid-template-columns:1fr 1fr;gap:48px;align-items:center;max-width:1400px;margin:0 auto;padding:134px 24px 32px}#app-shell .ps-h{font-size:36px;line-height:45px}}` +
  `</style>` +
  `<div class="ps-top"></div><div class="ps"><div><div class="box"><img ${imgAttrs} alt="" width="1000" height="1000" fetchpriority="high"></div>` +
  `<div class="ps-th"><i></i><i></i><i></i></div></div><div>` +
  `<p class="ps-h">${esc(PATRONES_HERO.headline)}</p><p class="ps-s">${esc(PATRONES_HERO.subtitle)}</p><p class="ps-st">★★★★★</p>` +
  `<div class="ps-b"><p style="font-weight:800;font-size:18px;margin:0 0 8px">${esc(PATRONES_HERO.bonusTitle)}</p>` +
  `<ul>${PATRONES_HERO.bonusItems.map((x) => `<li>✓ ${esc(x)}</li>`).join("")}</ul>` +
  `<p style="font-size:12px;color:#64748b;margin-top:8px">${esc(PATRONES_HERO.bonusNote)}</p></div></div></div>`;

/** Atributos de la portada, con los valores escapados. */
export const patronesShellImg = (src: string, srcSet?: string, sizes?: string) =>
  `src="${esc(src)}"` + (srcSet ? ` srcset="${esc(srcSet)}" sizes="${esc(sizes ?? "")}"` : "");
