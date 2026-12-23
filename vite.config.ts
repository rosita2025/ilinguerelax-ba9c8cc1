import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { patronesShellHtml, patronesShellImg } from "./src/lib/patronesHero";
import { PAGE_SHELLS } from "./src/lib/pageShell";
import { PATRONES_COVER_FILE, PATRONES_FAST_COVER_URL, PATRONES_PRODUCT_SLUG, PATRONES_MOBILE_COVER_URL, PATRONES_COVER_SRCSET, PATRONES_COVER_SIZES } from "./src/lib/patronesCover";

// Start the actual cover request while HTML is parsed, before React or the catalog.
// No other product downloads this image. A cached different admin cover is respected.
const patronesCoverPreload = () => ({
  name: "patrones-cover-preload",
  transformIndexHtml(html: string) {
    const hints = `var n=navigator.connection;var low=!!(n&&(n.saveData||/^(slow-2g|2g|3g)$/.test(n.effectiveType)||n.downlink>0&&n.downlink<=1.5));var u=low?${JSON.stringify(PATRONES_MOBILE_COVER_URL)}:${JSON.stringify(PATRONES_FAST_COVER_URL)};`;
    const script = `<script>(function(){if(location.pathname!==${JSON.stringify(`/products/${PATRONES_PRODUCT_SLUG}`)})return;try{var c=localStorage.getItem(${JSON.stringify(`ilr_cover_${PATRONES_PRODUCT_SLUG}`)});if(c&&c.indexOf(${JSON.stringify(PATRONES_COVER_FILE)})<0)return;}catch(e){}${hints}var l=document.createElement('link');l.rel='preload';l.as='image';if(!low){l.setAttribute('imagesrcset',${JSON.stringify(PATRONES_COVER_SRCSET)});l.setAttribute('imagesizes',${JSON.stringify(PATRONES_COVER_SIZES)});}l.href=u;l.setAttribute('fetchpriority','high');document.head.appendChild(l);})();</script>`;
    // Misma maqueta que la espera de React (PageFallback en App.tsx): ver patronesShellHtml en src/lib/patronesHero.ts.
    const js = (v: string) => JSON.stringify(v).replace(/</g, "\\u003c");
    const full = patronesShellHtml(patronesShellImg(PATRONES_FAST_COVER_URL, PATRONES_COVER_SRCSET, PATRONES_COVER_SIZES));
    const plain = patronesShellHtml(patronesShellImg("__SRC__"));
    const shell = `<script>(function(){if(location.pathname!==${JSON.stringify(`/products/${PATRONES_PRODUCT_SLUG}`)})return;${hints}var custom=false;try{var c=localStorage.getItem(${JSON.stringify(`ilr_cover_${PATRONES_PRODUCT_SLUG}`)});if(c&&c.indexOf(${JSON.stringify(PATRONES_COVER_FILE)})<0){u=c;custom=true;}}catch(e){}var sh=document.getElementById('app-shell');if(!sh)return;sh.innerHTML=(!low&&!custom)?${js(full)}:${js(plain)};if(low||custom)sh.querySelector('img').src=u;})();</script>`;
    const pages = `<script>(function(){var P=${JSON.stringify(PAGE_SHELLS).replace(/</g, "\\u003c")},h=P[location.pathname.replace(/\\/$/,"")],s=document.getElementById('app-shell');if(h&&s)s.innerHTML=h;})();</script>`;
    // Insert at the end of the document: the shell exists before the module runs.
    return html
      // Keep the early catalog promise, but do not download a second copy of the snapshot.
      .replace("p.then(function (d) {", `p.then(function (d) { if(sku===${JSON.stringify(PATRONES_PRODUCT_SLUG)} && d && String(d.cover_image_url).indexOf(${JSON.stringify(PATRONES_COVER_FILE)})>-1)return;`)
      .replace("</head>", () => `${script}</head>`).replace("</body>", () => `${shell}${pages}</body>`);
  },
});

// El CSS principal deja de bloquear el primer pintado: la pantalla inicial (en index.html) usa estilos
// en línea y el CSS se aplica en cuanto baja. React espera a que el CSS esté listo antes de dibujar.
const asyncMainCss = () => ({
  name: "async-main-css",
  enforce: "post" as const,
  transformIndexHtml(html: string) {
    let cssHref = "";
    const out = html.replace(
      /<link rel="stylesheet"([^>]*?) href="(\/assets\/index-[^"]+\.css)"([^>]*)>/,
      (_m, a, href, b) => {
        cssHref = href;
        return (
          `<link rel="stylesheet"${a} href="${href}"${b} media="print" data-async-css onload="this.media='all';window.__cssReady=1;window.dispatchEvent(new Event('ilr-css-ready'))">` +
          `<noscript><link rel="stylesheet" href="${href}"></noscript>`
        );
      },
    );
    // Un <link media="print"> se descarga con prioridad BAJA y React espera a que llegue para dibujar: se precarga con prioridad alta
    // desde el inicio del <head> (el mismo archivo, sin descargarlo dos veces).
    return cssHref ? out.replace("<head>", `<head><link rel="preload" as="style" crossorigin href="${cssHref}">`) : out;
  },
});

// Las páginas de producto (la entrada de los anuncios) arrancan a descargar su propio código desde que llega el HTML,
// en paralelo con el JS principal, en lugar de esperar a que éste termine de ejecutarse (ahorra ~1 s en móvil lento).
// Solo se precarga en rutas /products/…; el resto del sitio no descarga nada de más.
const productRoutePreload = () => ({
  name: "product-route-preload",
  enforce: "post" as const,
  transformIndexHtml: {
    order: "post" as const,
    handler(html: string, ctx: { bundle?: Record<string, any> }) {
      const bundle = ctx.bundle;
      if (!bundle) return html;
      const closure = (entryName: string) => {
        const start = Object.values(bundle).find(
          (c: any) => c.type === "chunk" && typeof c.facadeModuleId === "string" && c.facadeModuleId.includes(entryName),
        ) as any;
        if (!start) return [] as string[];
        const seen = new Set<string>();
        const walk = (file: string) => {
          if (seen.has(file)) return;
          const c = bundle[file];
          if (!c || c.type !== "chunk") return;
          seen.add(file);
          for (const i of c.imports ?? []) walk(i);
        };
        walk(start.fileName);
        // Lo que el HTML ya descarga (JS principal, vendors) no se repite: solo el código propio de la página.
        return [...seen].map((f) => `/${f}`).filter((u) => !html.includes(u));
      };
      const patrones = closure("pages/ProductPatronesEspeciales");
      // Base de datos: se usa apenas abre la página, pero no la frena; baja en paralelo con prioridad baja.
      const db = Object.values(bundle)
        .filter((c: any) => c.type === "chunk" && Object.keys(c.modules ?? {}).some((m) => m.replace(/\\/g, "/").endsWith("integrations/supabase/client.ts")))
        .map((c: any) => `/${c.fileName}`)
        .filter((u) => !html.includes(u));
      const palabras5000 = closure("pages/Product5000.tsx");
      const dynamic = closure("pages/ProductDynamic");
      const home = closure("pages/Index");
      // Checkout: la página y su bloque grande de métodos de pago (PaymentMethodsGroup, que se pedía recién al terminar
      // de ejecutar la página) bajan en paralelo desde que llega el HTML.
      const about = [...new Set([...closure("pages/AboutPage"), ...closure("components/FounderCommunity")])];
      const crady = closure("pages/CradyStoryPage");
      const checkout = [...new Set([...closure("pages/Checkout.tsx"), ...closure("components/checkout/PaymentMethodsGroup")])];
      if (!patrones.length && !palabras5000.length && !dynamic.length && !home.length && !checkout.length) return html;
      const script =
        `<script>(function(){try{var p=location.pathname;` +
        `${JSON.stringify(db)}.forEach(function(u){var l=document.createElement('link');l.rel='modulepreload';l.fetchPriority='low';l.href=u;document.head.appendChild(l);});` +
        // País por IP: se pide ya, en paralelo con el JS, para que precios y métodos de pago no esperen a que cargue la app.
        `if(/^\\/(products|checkouts)\\//.test(p)&&!localStorage.getItem('region_tier_v2')&&!/[?&]country=/.test(location.search)){window.__ilrGeo=fetch('https://ipapi.co/json/',{cache:'no-store'}).then(function(r){return r.ok?r.json():null}).catch(function(){return null});}` +
        `var H=${JSON.stringify(home)};` +
        `if(p==='/'){H.forEach(function(u){var l=document.createElement('link');l.rel='modulepreload';l.href=u;document.head.appendChild(l);});return;}` +
        `var C=${JSON.stringify(checkout)};if(/^\\/checkouts\\/(?!success|return|failure|pending|pendiente)[^/]+/.test(p)){C.forEach(function(u){var l=document.createElement('link');l.rel='modulepreload';l.href=u;document.head.appendChild(l);});return;}` +
        `var A=p.indexOf('/sobre-nosotros')===0?${JSON.stringify(about)}:p.indexOf('/historia-de-crady')===0?${JSON.stringify(crady)}:null;if(A){A.forEach(function(u){var l=document.createElement('link');l.rel='modulepreload';l.href=u;document.head.appendChild(l);});return;}` +
        `if(p.indexOf('/products/')!==0)return;` +
        `var L=p.indexOf('patrones-especiales-alfabeto-combinaciones-secretas-ingles')>-1?${JSON.stringify(patrones)}:p==='/products/5-000-palabras-en-ingles-con-pronunciacion-espanol-y-fonetica-uk-usa'?${JSON.stringify(palabras5000)}:${JSON.stringify(dynamic)};` +
        `L.forEach(function(u){var l=document.createElement('link');l.rel='modulepreload';l.href=u;document.head.appendChild(l);});}catch(e){}})();</script>`;
      return html.replace("</head>", `${script}</head>`);
    },
  },
});

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react(), mode === "development" && componentTagger(), patronesCoverPreload(), mode === "production" && asyncMainCss(), mode === "production" && productRoutePreload()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react/jsx-runtime", "react-dom", "react-router-dom", "react-helmet-async"],
          "vendor-ui": ["lucide-react", "clsx", "tailwind-merge"],
          // Aparte: Patrones y la portada abren sin animaciones de framer-motion (≈45 KB menos antes de mostrar la página).
          "vendor-motion": ["framer-motion"],
          "vendor-query": ["@tanstack/react-query"],
          "vendor-utils": ["date-fns", "lodash"],
        },
      },
    },
    // Los logos de pago pequeños (OXXO, SPEI, Mercado Pago, PayPal, Stripe) se quedan como archivos aparte:
    // incrustados en el JS (base64) se descargaban en TODOS los checkouts aunque solo se usen en algunos países.
    assetsInlineLimit: (file: string) => (/[\\/]src[\\/]assets[\\/](oxxo|spei|mercadopago|paypal|stripe|yape)-logo\./.test(file) ? false : undefined),
    chunkSizeWarningLimit: 1000,
  },
}));
