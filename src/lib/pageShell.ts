// Pantalla de carga de las páginas «Sobre nosotros» e «Historia de Crady»: título y texto reales desde el primer instante, en vez de una
// pantalla blanca mientras baja el JS. La usan el HTML inicial (vite.config.ts) y la espera de React (PageFallback en App.tsx).
const css =
  `<style>#app-shell .pg{text-align:center;line-height:1.5}` +
  `#app-shell .pg h1{font-size:30px;line-height:36px;font-weight:800;margin:0 0 16px}#app-shell .pg p{font-size:18px;line-height:28px;margin:0}` +
  `#app-shell .pg-a{padding:204px 16px 64px;background:#26a69a;color:#fff}#app-shell .pg-c{padding:188px 16px 40px;color:#0f172a;text-align:left;background:#f1f9f8}` +
  `#app-shell .pg img{display:block;width:100%;max-width:260px;box-sizing:border-box;padding:8px;height:auto;aspect-ratio:720/893;object-fit:cover;margin:0 auto 60px;border-radius:999px 999px 24px 24px;background:#d9efec}` +
  `#app-shell .pg-n{position:absolute;top:8px;left:16px;right:16px;height:58px;line-height:58px;padding:0 16px;border-radius:16px;background:#fff;box-shadow:0 2px 12px rgba(15,23,42,.08);font-size:19px;font-weight:700;color:#0f172a}` +
  `#app-shell .pg-f{padding:40px 16px;background:#eef8f7}#app-shell .pg-f img{max-width:300px;margin-bottom:0}` +
  `#app-shell .pg div{max-width:768px;margin:0 auto}</style>`;

const nav = `<div class="pg-n">iLingue Relax</div>`;
const photo = `<img src="/images/crady-ilingue-relax-600.webp" alt="" width="600" height="744" fetchpriority="high">`;

export const PAGE_SHELLS: Record<string, string> = {
  "/sobre-nosotros":
    `${css}${nav}<div class="pg pg-a"><div><h1>Sobre iLingue Relax: Aprendizaje de Idiomas Sin Estrés</h1><p>Conoce la historia detrás de iLingue Relax</p></div></div><div class="pg pg-f">${photo}</div>`,
  "/historia-de-crady":
    `${css}${nav}<div class="pg pg-c"><div>${photo}<h1>Aprendí inglés con vergüenza. Por eso creé iLingue Relax.</h1><p>Soy Crady, la fundadora de iLingue Relax. Esta es mi historia.</p></div></div>`,
};
