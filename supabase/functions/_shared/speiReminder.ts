// Correo para quien eligió pagar por SPEI (México) y no pulsó «Ya pagué».
// Lo envía `send-cart-reminders` EN LUGAR del recordatorio de «carrito abandonado» cuando el correo tiene un registro
// `manual_payments` con estado `spei_sin_confirmar`. Código puro (sin Deno ni red) para poder probarlo con vitest.

export const SPEI_WHATSAPP = "12512724704";

/** Solo se avisa al minuto 30 y al día 1; el de 7 días (cupón) no tiene sentido para alguien que quizá ya pagó. */
export const SPEI_REMINDER_STEPS = [30, 1440] as const;

export const SPEI_SUBJECTS: Record<number, string> = {
  30: "¿Ya hiciste tu transferencia SPEI? Te ayudamos a activar tu acceso",
  1440: "Tu pago por SPEI: si ya lo hiciste, escríbenos y activamos tu acceso",
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function speiWhatsappUrl(email: string): string {
  const text = `Hola! Ya hice mi pago por SPEI en iLingue Relax. Mi correo es ${email}. ¿Me activan mi acceso?`;
  return `https://wa.me/${SPEI_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

export function buildSpeiReminderHtml(opts: {
  name?: string;
  email: string;
  productNames: string[];
  step: number;
  recoverUrl: string;
}): string {
  const greeting = opts.name ? `Hola ${esc(opts.name.split(" ")[0])}` : "Hola";
  const intro = opts.step >= 1440
    ? "Ayer elegiste pagar por SPEI y todavía no nos llegó el aviso de tu pago."
    : "Vimos que elegiste pagar por SPEI en iLingue Relax.";
  const productsHtml = opts.productNames.slice(0, 8).map((n) => `
      <div style="border:1px solid #e2e8f0;border-radius:12px;padding:12px 16px;margin-bottom:8px;font-size:15px;font-weight:600;color:#0f172a">${esc(n)}</div>`).join("");
  const wa = speiWhatsappUrl(opts.email);
  return `<!DOCTYPE html>
<html lang="es"><body style="margin:0;padding:0;background:#f6f7fb;font-family:'Plus Jakarta Sans',Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(15,23,42,.08)">
        <tr><td style="padding:28px 28px 8px">
          <h1 style="margin:0 0 8px;font-size:22px;line-height:1.3">${greeting} 👋</h1>
          <p style="margin:0 0 12px;color:#475569">${intro}</p>
          <p style="margin:0 0 16px;color:#0f172a;font-weight:600">Si ya hiciste la transferencia, no tienes que hacer nada más: responde este correo o escríbenos por WhatsApp y activamos tu acceso hoy mismo.</p>
        </td></tr>
        <tr><td align="center" style="padding:0 28px 12px">
          <a href="${wa}" style="display:inline-block;background:#16a34a;color:#fff;text-decoration:none;font-weight:700;padding:14px 28px;border-radius:12px;font-size:16px">Ya pagué · escribir por WhatsApp</a>
        </td></tr>
        <tr><td style="padding:8px 28px 4px">
          <div style="font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.05em;margin-bottom:10px">Tu pedido</div>
          ${productsHtml}
          <p style="margin:12px 0 0;color:#475569;font-size:14px">Si todavía no hiciste la transferencia, tus productos siguen reservados y tus datos de pago siguen disponibles:</p>
        </td></tr>
        <tr><td align="center" style="padding:12px 28px 8px">
          <a href="${opts.recoverUrl}" style="display:inline-block;background:#0d9488;color:#fff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:12px;font-size:15px">Ver mis datos de pago →</a>
        </td></tr>
        <tr><td style="padding:8px 28px 24px;font-size:12px;color:#94a3b8;text-align:center">
          La verificación de un pago por SPEI puede tardar un poco; en cuanto lo confirmamos recibes tu acceso por correo.<br/>
          iLingue Relax · hola@ilinguerelax.com
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}
