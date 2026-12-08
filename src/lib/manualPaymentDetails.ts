import { MANUAL_BANKS, isManualBankId } from "@/lib/manualBankTransfers";

/**
 * Datos de los pagos MANUALES (Yape/Plin, SPEI, ACH, Bre-B, transferencias Wise) en UN solo lugar:
 * los usa el panel del checkout, el mensaje de WhatsApp y la página «pedido pendiente» (con botones de copiar).
 * No cambiar estos datos sin que la dueña los dé.
 */
export const YAPE_PHONE = "+51 972 119 741";
export const YAPE_NAME = "Carmen Rosa Aliaga Domínguez";

export const CLABE_NUMBER = "646180546709905176";
export const CLABE_HOLDER = "Carmen Rosa Aliaga Domínguez";
export const CLABE_BANK = "STP (Sistema de Transferencias y Pagos)";

// Transferencia ACH / Wire desde Estados Unidos (cuenta de EE. UU. a nombre de Youtumundial, vía Wise).
// Solo sirve para transferencias NACIONALES de EE. UU. (no para transferencias internacionales).
export const ACH_HOLDER = "Youtumundial";
export const ACH_ROUTING = "101019628";
export const ACH_ACCOUNT = "218587714436";
export const ACH_ACCOUNT_TYPE = "Checking";
export const ACH_BANK = "Lead Bank (Wise)";

// Transferencia Bre-B desde Colombia (cuenta virtual en COP; llave Bre-B).
export const BREB_KEY = "@CB9CI9T68";
export const BREB_HOLDER = "Carmen Rosa Aliaga";

/** WhatsApp de soporte/verificación de pagos manuales. */
export const MANUAL_WHATSAPP_NUMBER = "12512724704";
export const MANUAL_WHATSAPP_DISPLAY = "+1 251 272 4704";

export interface ManualPaymentDetails {
  /** Titular de la cuenta (o de la llave). */
  holder: string;
  /** Datos para copiar: número, CLABE, ruta, llave… */
  fields: { label: string; value: string }[];
}

/** Datos de la cuenta según el método elegido; null si el método no tiene (p. ej. Binance o un id desconocido). */
export function manualPaymentDetails(methodId: string): ManualPaymentDetails | null {
  if (isManualBankId(methodId)) {
    const bank = MANUAL_BANKS[methodId];
    return { holder: bank.holder, fields: bank.fields.map((f) => ({ label: f.label, value: f.value })) };
  }
  switch (methodId) {
    case "yape":
      return { holder: YAPE_NAME, fields: [{ label: "Yape / Plin", value: YAPE_PHONE }] };
    case "clabe":
      return { holder: CLABE_HOLDER, fields: [{ label: "CLABE", value: CLABE_NUMBER }, { label: "Banco", value: CLABE_BANK }] };
    case "ach_us":
      return {
        holder: ACH_HOLDER,
        fields: [
          { label: "Routing", value: ACH_ROUTING },
          { label: "Account", value: ACH_ACCOUNT },
          { label: "Type", value: ACH_ACCOUNT_TYPE },
          { label: "Bank", value: ACH_BANK },
        ],
      };
    case "bre_b_co":
      return { holder: BREB_HOLDER, fields: [{ label: "Llave Bre-B", value: BREB_KEY }] };
    default:
      return null;
  }
}

interface CartLine { id: string; name: string; quantity: number }

/**
 * Separa el producto principal de las ofertas que el comprador sumó («Agregar a tu compra»).
 * El principal es el que coincide con `parentSku`; si ese SKU no coincide con el id del carrito (el checkout usa slug/SKU del admin),
 * el principal es el PRIMER artículo del carrito (el producto de la página) y el resto son ofertas.
 */
export function splitOffers<T extends CartLine>(items: T[], parentSku?: string | null): { main: T[]; extras: T[] } {
  if (items.length <= 1) return { main: items, extras: [] };
  const byId = parentSku ? items.find((i) => i.id === parentSku) : undefined;
  const main = byId ?? items[0];
  return { main: [main], extras: items.filter((i) => i !== main) };
}

/** Mensaje de WhatsApp (en español, lo lee la dueña) con el pedido completo: producto, oferta, correo, monto y estado. */
export function buildManualWaMessage(a: {
  methodLabel: string;
  orderNumber: string;
  name: string;
  email: string;
  amountText: string;
  items: CartLine[];
  parentSku?: string | null;
  extraLines?: string[];
}): string {
  const { main, extras } = splitOffers(a.items, a.parentSku);
  const line = (i: CartLine) => `• ${i.name}${i.quantity > 1 ? ` x${i.quantity}` : ""}`;
  return (
    `Hola! 👋 Quiero pagar con ${a.methodLabel}.\n\n` +
    `📦 Pedido: ${a.orderNumber}\n` +
    `👤 Nombre: ${a.name}\n` +
    `📧 Email: ${a.email}\n` +
    `💰 Monto: ${a.amountText}\n` +
    (a.extraLines?.length ? `${a.extraLines.join("\n")}\n` : "") +
    `\n🛒 Producto:\n${main.map(line).join("\n")}\n` +
    (extras.length ? `\n➕ Con oferta:\n${extras.map(line).join("\n")}\n` : `\n➕ Sin oferta adicional\n`) +
    `\n⏳ Estado: pendiente de pago\n` +
    `Te envío la captura de mi pago apenas lo haga. Gracias!`
  );
}
