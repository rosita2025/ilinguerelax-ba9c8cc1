/**
 * SPEI sin confirmar (México): mucha gente (sobre todo mayor) copia la CLABE, paga en su banco y no vuelve a pulsar «Ya pagué».
 * En cuanto el comprador lleva unos segundos con la CLABE a la vista y sus datos completos, el checkout deja un registro con este estado
 * especial. NO es `pending`: ningún proceso lo cuenta como compra ni como pago enviado (analíticas, entrega, recordatorios de pago
 * pendiente…). Solo lo ve el admin en «Pagos manuales → Sin confirmar» para compararlo con el depósito y verificarlo.
 */
export const SPEI_UNCONFIRMED = "spei_sin_confirmar";

/** Segundos con la CLABE a la vista (con datos completos y total estable) antes de dejar el registro. */
export const SPEI_INTENT_DELAY_MS = 12_000;

export const SPEI_INTENT_NOTE =
  "SIN CONFIRMAR: el comprador vio la CLABE de SPEI pero no pulsó «Ya pagué». Compara con el depósito (monto y nombre) y verifícalo si ya llegó.";

/** Firma de lo que ya se registró en esta visita: mismo correo, mismo total y mismos productos = no se vuelve a guardar. */
export function speiIntentSignature(email: string, totalUsd: string | number, itemIds: string[]): string {
  return `${email.trim().toLowerCase()}|${Number(totalUsd).toFixed(2)}|${[...itemIds].map((i) => i.toLowerCase()).sort().join(",")}`;
}

/** Número de pedido del registro «sin confirmar»: prefijo propio para no chocar con los ILR-MX-#### de «Ya pagué» (el número es único). */
export function speiIntentOrderNumber(now = Date.now(), rnd = Math.random()): string {
  return `ILR-MXS-${now.toString(36).toUpperCase().slice(-5)}${Math.floor(rnd * 1296).toString(36).toUpperCase().padStart(2, "0")}`;
}

type Row = { id: string; buyer_email: string | null; method: string; status: string; created_at: string };

/**
 * Qué registros «sin confirmar» se muestran al admin: se ocultan los de quien ya avisó después (hay un pedido `clabe_mx` suyo con otro
 * estado) y, si dejó varios, solo queda el último de cada correo. El resto de filas pasa tal cual.
 */
export function visibleSpeiRows<T extends Row>(rows: T[]): T[] {
  const email = (r: Row) => (r.buyer_email ?? "").trim().toLowerCase();
  const at = (r: Row) => new Date(r.created_at).getTime();
  const confirmed = rows.filter((r) => r.method === "clabe_mx" && r.status !== SPEI_UNCONFIRMED);
  const latest = new Map<string, T>();
  for (const r of rows) {
    if (r.status !== SPEI_UNCONFIRMED) continue;
    const k = email(r);
    const prev = latest.get(k);
    if (!prev || at(r) > at(prev)) latest.set(k, r);
  }
  return rows.filter((r) => {
    if (r.status !== SPEI_UNCONFIRMED) return true;
    if (latest.get(email(r))?.id !== r.id) return false;
    return !confirmed.some((c) => email(c) === email(r) && at(c) >= at(r));
  });
}
