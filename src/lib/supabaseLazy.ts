/**
 * Cliente de la base de datos bajo demanda. La librería pesa ≈50 KB comprimidos y todo lo que corre al ABRIR la página la usa en segundo
 * plano (analítica, precios en vivo, validar carrito): así la página se muestra sin esperarla. Es el MISMO cliente único de siempre.
 * Los módulos del arranque deben usar esto; checkout, panel y demás páginas pueden seguir importando el cliente directamente.
 */
type Client = typeof import("@/integrations/supabase/client")["supabase"];
let pending: Promise<Client> | null = null;

export function getSupabase(): Promise<Client> {
  if (!pending) {
    pending = import("@/integrations/supabase/client")
      .then((m) => m.supabase)
      .catch((err) => {
        pending = null; // corte de red: el próximo uso lo vuelve a intentar
        throw err;
      });
  }
  return pending;
}

/** Llamada que nadie espera (analítica). Los datos se arman AHORA (URL, hora, producto) y se envían en cuanto el cliente está listo. */
export function invokeInBackground(fn: string, options: { body: Record<string, unknown> }): void {
  void getSupabase()
    .then((s) => s.functions.invoke(fn, options))
    .catch((e) => console.error(`${fn} error:`, e));
}
