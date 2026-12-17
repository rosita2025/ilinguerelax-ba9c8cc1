import { Lock } from "lucide-react";
import { useI18n } from "@/i18n/I18nContext";
import { useCheckoutPruebaStore } from "@/stores/checkoutStore";
import { isBuyerValid } from "@/components/checkout/BuyerInfoForm";
import { useDisplayTotal } from "@/stores/checkoutDisplayTotal";

/**
 * Barra fija inferior del checkout (SOLO celular y tableta). Es el ÚNICO botón de pagar en esos tamaños:
 *  1) Faltan datos        → «Llena tu nombre, correo y WhatsApp» / «Falta tu WhatsApp»          (gris oscuro)  → lleva al formulario.
 *  2) Datos listos        → «Elige tu método de pago»             (verde marca)  → lleva a los métodos.
 *  3) Método elegido      → «Pagar con tarjeta · $15.00»          (amarillo)     → paga.
 * En el paso 3 la barra queda SIEMPRE visible (tarjeta, Yape, SPEI, ACH, OXXO, transferencias…): los botones de pagar de
 * dentro de la página (`[data-pay-action]`) se esconden en celular (`max-lg:hidden`) y la barra pulsa el que corresponde
 * al método elegido, así que el comprador ve las ofertas antes de pagar y nunca hay dos botones. En computadora no hay
 * barra: se usan los botones de la página. Si el método paga dentro de su propio formulario (Stripe incrustado, Whop),
 * no hay botón de la página y la barra lleva a ese formulario.
 * El precio es el mismo del botón (con ofertas y cupón) y se actualiza solo.
 */
export function StickyPayCTA() {
  const { language } = useI18n();
  const buyer = useCheckoutPruebaStore((s) => s.buyer);
  const hasPhysicalItems = useCheckoutPruebaStore((s) => s.hasPhysicalItems());
  const selectedMethod = useCheckoutPruebaStore((s) => s.selectedMethod);
  const valid = isBuyerValid(buyer, hasPhysicalItems);
  const price = useDisplayTotal((st) => st.price);
  const methodName = useDisplayTotal((st) => st.methodName);
  const step: 1 | 2 | 3 = !valid ? 1 : selectedMethod && methodName ? 3 : 2;
  // Ya llenó nombre y correo pero falta el WhatsApp (obligatorio): antes la barra seguía diciendo «Llena tu nombre y correo» y parecía un error.
  const onlyPhoneMissing = !valid && isBuyerValid({ ...buyer, phone: "0000000" }, hasPhysicalItems);

  const t = (es: string, en: string, fr: string, it: string, pt: string) =>
    language === "en" ? en : language === "fr" ? fr : language === "it" ? it : language === "pt" ? pt : es;

  let label: string;
  let color: string;
  if (step === 1) {
    label = onlyPhoneMissing
      ? t("Falta tu WhatsApp", "Add your WhatsApp number", "Ajoutez votre numéro WhatsApp", "Aggiungi il tuo WhatsApp", "Falta seu WhatsApp")
      : t("Llena tu nombre, correo y WhatsApp", "Fill in your name, email and WhatsApp", "Renseignez nom, e-mail et WhatsApp", "Inserisci nome, e-mail e WhatsApp", "Preencha nome, e-mail e WhatsApp");
    color = "bg-neutral-800 text-white hover:bg-neutral-700";
  } else if (step === 2) {
    label = t("Elige tu método de pago", "Choose your payment method", "Choisissez votre moyen de paiement", "Scegli il metodo di pagamento", "Escolha a forma de pagamento");
    color = "bg-primary text-primary-foreground hover:opacity-90";
  } else {
    const pay = t("Pagar con", "Pay with", "Payer avec", "Paga con", "Pagar com");
    label = `${pay} ${methodName}${price ? ` · ${price}` : ""}`;
    color = "bg-amber-400 text-neutral-900 hover:bg-amber-500";
  }

  const onTap = () => {
    if (step === 3) {
      // El botón real (escondido en celular) hace todo: valida, guarda el pedido, abre WhatsApp / el pago, etc.
      const real = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-pay-action]")).find((b) => !b.disabled);
      if (real) {
        real.click();
        return;
      }
      // Si el botón existe pero está ocupado (procesando), no se vuelve a pulsar.
      if (document.querySelector("button[data-pay-action]")) return;
    }
    const el = document.getElementById(step === 1 ? "buyer-info-section" : "payment-methods-section");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 pb-[env(safe-area-inset-bottom)]">
      <div className="max-w-6xl mx-auto px-3 py-2.5">
        <button
          type="button"
          onClick={onTap}
          data-sticky-step={step}
          className={`w-full min-h-12 rounded-xl px-3 py-2 font-bold text-base leading-tight flex items-center justify-center gap-2 text-center shadow-lg active:scale-[0.99] transition ${color}`}
        >
          {step === 3 && <Lock className="w-4 h-4 shrink-0" />}
          <span className="line-clamp-2">{label}</span>
        </button>
      </div>
    </div>
  );
}
