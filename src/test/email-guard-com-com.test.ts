import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { checkEmail } from "@/lib/emailGuard";

describe("correos con dominio repetido o con basura", () => {
  it("corrige .com.com y basura numérica al dominio confiable", () => {
    expect(checkEmail("daniela@hotmail.com.com").email).toBe("daniela@hotmail.com");
    expect(checkEmail("laura@gmail.com.202.com").email).toBe("laura@gmail.com");
    expect(checkEmail("ana@gmial.com").email).toBe("ana@gmail.com");
    expect(checkEmail("ana@hotmial.com").email).toBe("ana@hotmail.com");
  });
  it("no toca dominios reales con país (yahoo.com.mx, hotmail.com.ar, yahoo.com.co)", () => {
    expect(checkEmail("a@yahoo.com.mx").email).toBe("a@yahoo.com.mx");
    expect(checkEmail("a@hotmail.com.ar").email).toBe("a@hotmail.com.ar");
    expect(checkEmail("a@yahoo.com.co").email).toBe("a@yahoo.com.co");
  });
  it("el servidor tiene la misma regla y el rastreador espera 10 s", () => {
    const srv = fs.readFileSync("supabase/functions/_shared/emailGuard.ts", "utf8");
    expect(srv).toContain("(gmail|hotmail|outlook|yahoo|icloud|live)");
    const hook = fs.readFileSync("src/hooks/useAbandonedCheckoutTracker.ts", "utf8");
    expect(hook).toContain("}, 10000);");
  });
});
