// Visitas que llegan a través de un proxy (p. ej. el dominio de backend de Lovable Cloud, que va detrás de
// Cloudflare): el proxy NO reenvía el user-agent del navegador y la IP que ve la función es la de Cloudflare.
// Sin este arreglo `log-funnel-event` marcaba a TODOS los visitantes como bots («empty_ua») y los mandaba a US.

const CLOUDFLARE_V6 = /^(2a06:98c|2606:47|2803:f800|2405:b500|2405:8100|2c0f:f248|2a09:bac)/i;
const CLOUDFLARE_V4 = [
  /^173\.245\./, /^103\.21\.24[4-7]\./, /^103\.22\.20[0-3]\./, /^103\.31\.[4-7]\./, /^141\.101\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^108\.162\.(19[2-9]|2\d\d)\./, /^190\.93\.2(4\d|5\d)\./, /^188\.114\.(9[6-9]|1[01]\d)\./, /^197\.234\.2(4[0-3])\./,
  /^198\.41\.(12[89]|1[3-9]\d|2\d\d)\./, /^162\.15[89]\./, /^104\.(1[6-9]|2\d|3[01])\./, /^172\.(6[4-9]|7[01])\./,
  /^131\.0\.(7[2-5])\./,
];

export const isCloudflareIp = (ip: string | null | undefined): boolean => {
  if (!ip) return false;
  const v = ip.trim();
  if (v.includes(":")) return CLOUDFLARE_V6.test(v);
  return CLOUDFLARE_V4.some((r) => r.test(v));
};

export const MIN_UA_LENGTH = 15;

/** UA del encabezado y, si el proxy lo quitó, el que manda el propio navegador en el cuerpo (`ua`). */
export const pickUserAgent = (
  headerUa: string | null | undefined,
  bodyUa: unknown,
): { ua: string; viaProxy: boolean } => {
  const h = (headerUa ?? "").trim();
  if (h.length >= MIN_UA_LENGTH) return { ua: h, viaProxy: false };
  const b = typeof bodyUa === "string" ? bodyUa.trim().slice(0, 300) : "";
  if (b.length >= MIN_UA_LENGTH) return { ua: b, viaProxy: true };
  return { ua: h, viaProxy: false };
};

// Rastreador que ejecuta JavaScript (≈300 sesiones/día desde el 10-dic, casi todas en «/», sin país, 1–2 eventos,
// incluso con los macros de anuncio sin rellenar «utm:{{campaign.id}}»): usa SIEMPRE este user-agent exacto de
// Windows + Chrome 152 (versión fija; las personas usan versiones más nuevas: ayer 0 de 243 sesiones y el 9-dic 0 de 75).
// Solo se aplica cuando el user-agent llegó por el cuerpo (proxy), nunca a quien trae el encabezado normal.
const PROXY_CRAWLER_UA =
  /^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/(\d{2,3})\.0\.0\.0 Safari\/537\.36$/;

// Windows 10 se actualiza solo: una persona NO usa un Chrome de escritorio ≤ 152 (el rastreador usa 152 y otros más viejos: 113, 115, 116, 146…).
export const isProxyCrawlerUa = (ua: string | null | undefined): boolean => {
  const m = ua ? PROXY_CRAWLER_UA.exec(ua.trim()) : null;
  return !!m && Number(m[1]) <= 152;
};
