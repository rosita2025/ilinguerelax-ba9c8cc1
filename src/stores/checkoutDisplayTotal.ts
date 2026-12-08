import { create } from "zustand";

/**
 * Precio que se le muestra al comprador (el mismo del botón de pagar: moneda local, ya con ofertas y cupón).
 * Lo publica `PaymentMethodsGroup` y lo lee la barra fija de compra (`StickyPayCTA`), así el precio de la barra nunca discrepa del de los métodos de pago.
 * `null` mientras no se conoce (cargando): la barra muestra solo «Comprar».
 */
export const useDisplayTotal = create<{ label: string | null; setLabel: (label: string | null) => void }>((set) => ({
  label: null,
  setLabel: (label) => set((s) => (s.label === label ? s : { label })),
}));
