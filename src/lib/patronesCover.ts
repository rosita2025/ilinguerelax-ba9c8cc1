// Copia liviana de la portada ACTUAL del admin (1254x1254). Si se cambia la portada en el admin hay que regenerar estos dos
// archivos y PATRONES_COVER_SOURCE; si no, la primera visita ve la portada vieja y luego baja la nueva (dos descargas).
const fastCover = { url: "/images/patrones-portada-n7xm1-800.webp" };
const mobileCover = { url: "/images/patrones-portada-n7xm1-480.webp" };

// This identifies the snapshot only; a different admin cover always takes precedence.
export const PATRONES_COVER_SOURCE = "https://opyitzdvvurdyyyzkwwv.supabase.co/storage/v1/object/public/product-images/patrones-especiales-alfabeto-combinaciones-secretas-ingles/1794786401947-n7xm1.webp";
/** Lovable reescribe el dominio de Supabase al publicar (y la base de datos devuelve el original): se compara SOLO el nombre del archivo. */
export const PATRONES_COVER_FILE = "1794786401947-n7xm1.webp";
export const isPatronesSnapshotCover = (url: string | null | undefined): boolean =>
  !!url && url.split("?")[0].endsWith(`/${PATRONES_COVER_FILE}`);
export const PATRONES_FAST_COVER_URL = fastCover.url;
export const PATRONES_MOBILE_COVER_URL = mobileCover.url;
export const PATRONES_COVER_SRCSET = `${mobileCover.url} 480w, ${fastCover.url} 800w`;
export const PATRONES_COVER_SIZES = "(max-width: 767px) calc(100vw - 32px), 560px";
export const PATRONES_PRODUCT_SLUG = "patrones-especiales-alfabeto-combinaciones-secretas-ingles";