// ¿Este estado de una compra de pasarela significa «ya cobrada»? Una sola lista para /admin/analytics.
// dLocal Go manda «PAID» (y a veces «COMPLETED»/«SUCCEEDED»), Stripe/Mercado Pago «approved»/«succeeded»,
// las compras manuales «verified». Antes solo se aceptaban «approved», «verified», «complete(d)»: una venta de dLocal
// con estado «PAID» salía en «Compras pendientes» y la tarjeta de dLocal Go mostraba 0 ventas y «1 pendiente».
// Los estados intermedios (pending, in_process, authorized, requires_action…) y los fallidos NO cuentan.
const APPROVED_STATUSES = new Set([
  "approved", "verified", "complete", "completed", "paid", "succeeded", "success", "settled", "captured",
]);

export function isApprovedGatewayStatus(status: unknown): boolean {
  return APPROVED_STATUSES.has(String(status ?? "").trim().toLowerCase());
}
