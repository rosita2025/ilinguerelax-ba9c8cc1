import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { useI18n } from "@/i18n/I18nContext";
import { useCheckoutPruebaStore } from "@/stores/checkoutStore";
import { isBuyerValid } from "@/components/checkout/BuyerInfoForm";
import { useDisplayTotal } from "@/stores/checkoutDisplayTotal";

/**
 * Barra fija inferior del checkout (solo móvil). Guía al comprador en 3 pasos, cada uno con su color:
 *  1) Faltan datos        → «Llena tu nombre y correo»            (gris oscuro)  → lleva al formulario.
 *  2) Datos listos        → «Elige tu método de pago»             (verde marca)  → lleva a los métodos.
 *  3) Método elegido      → «Pagar con tarjeta · $15.00»          (amarillo)     → toca el botón real de pagar.
 * El precio es el mismo del botón de la página (con ofertas y cupón) y se actualiza solo.
 * En el paso 3 la barra se esconde mientras el botón real de pagar (`[data-pay-action]`) está a la vista, para no
 * mostrar dos botones iguales; si el método paga dentro de su propio formulario (p. ej. Stripe incrustado), la barra
 * lleva a ese formulario.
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

  // ¿El botón real de pagar ya está en pantalla? (solo importa en el paso 3)
  const [payVisible, setPayVisible] = useState(false);
  useEffect(() => {
    if (step !== 3) { setPayVisible(false); return; }
    let raf = 0;
    const check = () => {
      raf = 0;
      const vh = window.innerHeight;
      const visible = Array.from(document.querySelectorAll<HTMLElement>("[data-pay-action]")).some((el) => {
        const r = el.getBoundingClientRect();
        return r.height > 0 && r.top < vh - 72 && r.bottom > 0;
      });
      setPayVisible(visible);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(check); };
    check();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const timer = window.setInterval(schedule, 600); // el botón aparece/desaparece al cambiar de método u ofertas
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.clearInterval(timer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [step, selectedMethod]);

  if (step === 3 && payVisible) return null;

  const t = (es: string, en: string, fr: string, it: string, pt: string) =>
    language === "en" ? en : language === "fr" ? fr : language === "it" ? it : language === "pt" ? pt : es;

  let label: string;
  let color: string;
  if (step === 1) {
    label = t("Llena tu nombre y correo", "Fill in your name and email", "Renseignez votre nom et e-mail", "Inserisci nome ed e-mail", "Preencha seu nome e e-mail");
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
      const real = Array.from(document.querySelectorAll<HTMLButtonElement>("button[data-pay-action]")).find((b) => !b.disabled && b.getBoundingClientRect().height > 0);
      if (real) {
        real.scrollIntoView({ behavior: "smooth", block: "center" });
        real.click();
        return;
      }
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
