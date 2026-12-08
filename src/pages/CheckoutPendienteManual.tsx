import { Link, useSearchParams } from "react-router-dom";
import { Clock, MessageCircle, ShieldCheck, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Helmet } from "react-helmet-async";
import { useState } from "react";
import { useI18n } from "@/i18n/I18nContext";
import {
  manualPaymentDetails,
  buildManualWaMessage,
  MANUAL_WHATSAPP_NUMBER,
  MANUAL_WHATSAPP_DISPLAY,
} from "@/lib/manualPaymentDetails";

const WHATSAPP_FALLBACK = "https://wa.link/unpa9n";

const pick = (language: string, es: string, en: string, fr: string, it: string, pt: string) =>
  language === "en" ? en : language === "fr" ? fr : language === "it" ? it : language === "pt" ? pt : es;

/** Fila con un dato y su botón «Copiar» (número de cuenta, CLABE, llave, monto, WhatsApp…). */
function CopyRow({ label, value, language, mono = true }: { label: string; value: string; language: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* noop */ }
  };
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-t first:border-t-0 border-border">
      <div className="min-w-0 text-left">
        <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">{label}</p>
        <p className={mono ? "font-mono font-bold text-base break-all" : "font-bold text-base break-words"}>{value}</p>
      </div>
      <button
        type="button"
        onClick={copy}
        className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition-colors ${
          copied ? "border-green-600 bg-green-50 text-green-700 dark:bg-green-950/30 dark:text-green-400" : "border-border bg-background hover:bg-muted"
        }`}
      >
        {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        {copied ? pick(language, "Copiado", "Copied", "Copié", "Copiato", "Copiado") : pick(language, "Copiar", "Copy", "Copier", "Copia", "Copiar")}
      </button>
    </div>
  );
}

export default function CheckoutPendienteManual() {
  const { language } = useI18n();
  const [params] = useSearchParams();
  const orderNumber = params.get("order") || "";
  const name = params.get("name") || "";
  const email = params.get("email") || "";
  // El monto a copiar va limpio: sin el «(USD $9.00)» de referencia.
  const amount = (params.get("amount") || "").replace(/\s*\(USD[^)]*\)/i, "").trim();
  const method = params.get("method") || "Yape/Plin";
  const methodId = params.get("m") || "";
  const products = (params.get("products") || "").split(" | ").filter(Boolean);
  const extras = (params.get("extras") || "").split(" | ").filter(Boolean);
  // Los productos llegan como «Nombre xN»; las ofertas, solo con el nombre: se separan comparando el nombre.
  const strip = (p: string) => p.replace(/ x\d+$/, "");
  const mainProducts = products.filter((p) => !extras.includes(strip(p)));
  const offerProducts = products.filter((p) => extras.includes(strip(p)));

  const details = methodId ? manualPaymentDetails(methodId) : null;

  const waMessage = buildManualWaMessage({
    methodLabel: method,
    orderNumber,
    name,
    email,
    amountText: amount,
    items: products.map((p, idx) => ({ id: extras.includes(strip(p)) ? `extra-${idx}` : `main-${idx}`, name: strip(p), quantity: 1 })),
    parentSku: mainProducts.length ? "main-0" : null,
  });
  const waUrl = orderNumber || name || amount
    ? `https://wa.me/${MANUAL_WHATSAPP_NUMBER}?text=${encodeURIComponent(waMessage)}`
    : WHATSAPP_FALLBACK;

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4 py-10">
      <Helmet>
        <title>{pick(language, "Pedido pendiente de pago · iLingue Relax", "Order pending payment · iLingue Relax", "Commande en attente de paiement · iLingue Relax", "Ordine in attesa di pagamento · iLingue Relax", "Pedido pendente de pagamento · iLingue Relax")}</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      <div className="max-w-lg w-full text-center space-y-5">
        <div className="w-16 h-16 rounded-full bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center mx-auto">
          <Clock className="w-8 h-8 text-amber-600 dark:text-amber-400" />
        </div>
        <h1 className="text-2xl font-bold">
          {pick(language, "¡Listo! Tu pedido quedó pendiente de pago", "Done! Your order is pending payment", "C'est fait ! Votre commande attend le paiement", "Fatto! Il tuo ordine è in attesa di pagamento", "Pronto! Seu pedido está pendente de pagamento")}
        </h1>

        {/* Pedido */}
        <div className="rounded-xl border bg-card p-4 text-left text-sm space-y-2">
          {orderNumber && <CopyRow label={pick(language, "Número de pedido", "Order number", "Numéro de commande", "Numero ordine", "Número do pedido")} value={orderNumber} language={language} />}
          {mainProducts.length > 0 && (
            <div>
              <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">{pick(language, "Producto", "Product", "Produit", "Prodotto", "Produto")}</p>
              {mainProducts.map((p) => <p key={p} className="font-semibold">{p}</p>)}
            </div>
          )}
          <div>
            <p className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">{pick(language, "Oferta agregada", "Added offer", "Offre ajoutée", "Offerta aggiunta", "Oferta adicionada")}</p>
            {offerProducts.length > 0
              ? offerProducts.map((p) => <p key={p} className="font-semibold">+ {p}</p>)
              : <p className="text-muted-foreground">{pick(language, "Sin oferta adicional", "No extra offer", "Sans offre supplémentaire", "Nessuna offerta aggiuntiva", "Sem oferta adicional")}</p>}
          </div>
          {name && <p><span className="text-muted-foreground">{pick(language, "Nombre", "Name", "Nom", "Nome", "Nome")}:</span> <strong>{name}</strong></p>}
          {email && <p><span className="text-muted-foreground">Email:</span> {email}</p>}
          {method && <p><span className="text-muted-foreground">{pick(language, "Método", "Method", "Méthode", "Metodo", "Método")}:</span> {method}</p>}
        </div>

        {/* Datos para pagar */}
        {(details || amount) && (
          <div className="rounded-xl border-2 border-primary/40 bg-primary/5 p-4 text-left">
            <p className="font-bold text-sm mb-1">
              {pick(language, "Datos para pagar", "Payment details", "Données de paiement", "Dati per pagare", "Dados para pagar")}
            </p>
            {amount && <CopyRow label={pick(language, "Monto exacto", "Exact amount", "Montant exact", "Importo esatto", "Valor exato")} value={amount} language={language} />}
            {details && (
              <>
                <CopyRow label={pick(language, "Titular", "Account holder", "Titulaire", "Intestatario", "Titular")} value={details.holder} language={language} mono={false} />
                {details.fields.map((f) => <CopyRow key={f.label} label={f.label} value={f.value} language={language} />)}
              </>
            )}
          </div>
        )}

        {/* Pasos */}
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 text-left text-sm space-y-2">
          <p className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-2">
            <MessageCircle className="w-4 h-4" /> {pick(language, "Qué hacer ahora", "What to do now", "Que faire maintenant", "Cosa fare ora", "O que fazer agora")}
          </p>
          <ol className="list-decimal pl-5 space-y-1 text-amber-900/90 dark:text-amber-100/90">
            <li>{pick(language, "Paga el monto exacto con los datos de arriba.", "Pay the exact amount with the details above.", "Payez le montant exact avec les données ci-dessus.", "Paga l'importo esatto con i dati qui sopra.", "Pague o valor exato com os dados acima.")}</li>
            <li>{pick(language, "Envíanos la captura del pago por WhatsApp (el mensaje ya lleva tu pedido).", "Send us the payment screenshot on WhatsApp (the message already includes your order).", "Envoyez-nous la capture du paiement sur WhatsApp (le message inclut déjà votre commande).", "Inviaci lo screenshot del pagamento su WhatsApp (il messaggio include già il tuo ordine).", "Envie o comprovante por WhatsApp (a mensagem já leva o seu pedido).")}</li>
            <li>{pick(language, "Cuando lo confirmemos (1 a 24 horas), te llega el acceso a tu correo.", "Once we confirm it (1 to 24 hours), your access arrives by email.", "Dès que nous le confirmons (1 à 24 h), l'accès arrive par e-mail.", "Appena lo confermiamo (1-24 ore), l'accesso arriva via e-mail.", "Quando confirmarmos (1 a 24 horas), o acesso chega por e-mail.")}</li>
          </ol>
        </div>

        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-2 w-full justify-center bg-[#25D366] hover:bg-[#20b358] text-white font-semibold py-3 rounded-xl transition-colors"
        >
          <MessageCircle className="w-5 h-5" />
          {pick(language, "Enviar comprobante por WhatsApp", "Send receipt on WhatsApp", "Envoyer le reçu sur WhatsApp", "Invia la ricevuta su WhatsApp", "Enviar comprovante por WhatsApp")}
        </a>

        <div className="rounded-xl border bg-card px-4 text-left">
          <CopyRow label="WhatsApp" value={MANUAL_WHATSAPP_DISPLAY} language={language} />
        </div>

        <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground pt-1">
          <ShieldCheck className="w-3.5 h-3.5" />
          {pick(language, "Verificación manual segura · si tienes dudas, escríbenos al WhatsApp", "Secure manual verification · questions? Message us on WhatsApp", "Vérification manuelle sécurisée · une question ? Écrivez-nous sur WhatsApp", "Verifica manuale sicura · domande? Scrivici su WhatsApp", "Verificação manual segura · dúvidas? Escreva no WhatsApp")}
        </div>

        <div className="flex gap-2 justify-center pt-2">
          <Button asChild variant="outline"><Link to="/checkouts">{pick(language, "Volver al checkout", "Back to checkout", "Retour au paiement", "Torna al checkout", "Voltar ao checkout")}</Link></Button>
          <Button asChild><Link to="/">{pick(language, "Ir al inicio", "Go to home", "Aller à l'accueil", "Vai alla home", "Ir para o início")}</Link></Button>
        </div>
      </div>
    </div>
  );
}
