import { create } from "zustand";

/**
 * Lo que la barra fija de compra (`StickyPayCTA`) necesita saber del pago: el precio que ve el comprador
 * (el mismo del botón de pagar: moneda local, con ofertas y cupón) y el nombre corto del método elegido
 * («tarjeta», «OXXO», «Yape», «transferencia»…). Lo publica `PaymentMethodsGroup`.
 * `price` es null mientras no se conoce (cargando) y `methodName` es null mientras no hay método elegido.
 */
type DisplayState = {
  price: string | null;
  methodName: string | null;
  set: (v: { price: string | null; methodName: string | null }) => void;
};

export const useDisplayTotal = create<DisplayState>((set) => ({
  price: null,
  methodName: null,
  set: (v) => set((s) => (s.price === v.price && s.methodName === v.methodName ? s : v)),
}));
