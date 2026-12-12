import { describe, expect, it } from "vitest";
import { isCloudflareIp, isProxyCrawlerUa, pickUserAgent } from "../../supabase/functions/_shared/funnelProxy";

describe("log-funnel-event detrás de un proxy (Lovable Cloud / Cloudflare)", () => {
  it("reconoce IPs de Cloudflare (la que llenó el panel de «bots»)", () => {
    expect(isCloudflareIp("2a06:98c0:3600::103")).toBe(true);
    expect(isCloudflareIp("2606:4700:4700::1111")).toBe(true);
    expect(isCloudflareIp("104.18.4.1")).toBe(true);
    expect(isCloudflareIp("172.68.10.2")).toBe(true);
  });
  it("no confunde visitantes reales con Cloudflare", () => {
    expect(isCloudflareIp("190.42.10.5")).toBe(false);
    expect(isCloudflareIp("2800:200:1::1")).toBe(false);
    expect(isCloudflareIp("8.8.8.8")).toBe(false);
    expect(isCloudflareIp(null)).toBe(false);
  });
  it("usa el user-agent del encabezado si llega", () => {
    const h = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15";
    expect(pickUserAgent(h, "otro")).toEqual({ ua: h, viaProxy: false });
  });
  it("si el proxy lo quitó, usa el que manda el navegador", () => {
    const b = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 FB_IAB/FB4A";
    expect(pickUserAgent("", b)).toEqual({ ua: b, viaProxy: true });
    expect(pickUserAgent(null, b).viaProxy).toBe(true);
  });
  it("sin ninguno de los dos queda vacío (se sigue contando como bot)", () => {
    expect(pickUserAgent("", undefined)).toEqual({ ua: "", viaProxy: false });
    expect(pickUserAgent("", "x")).toEqual({ ua: "", viaProxy: false });
  });

  it("reconoce al rastreador de Chrome 152 y no a personas con otras versiones", () => {
    const bot = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
    expect(isProxyCrawlerUa(bot)).toBe(true);
    expect(isProxyCrawlerUa(bot.replace("152", "158"))).toBe(false);
    expect(isProxyCrawlerUa(bot.replace("152", "116"))).toBe(true);
    expect(isProxyCrawlerUa(bot.replace("152", "146"))).toBe(true);
    expect(isProxyCrawlerUa(bot.replace("152", "153"))).toBe(false);
    expect(isProxyCrawlerUa(bot + " Edg/152.0.0.0")).toBe(false);
    expect(isProxyCrawlerUa("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15")).toBe(false);
    expect(isProxyCrawlerUa(null)).toBe(false);
  });
});

describe("IP del equipo y proxy", () => {
  it("la IP de Cloudflare nunca cuenta como IP del equipo", async () => {
    const { callerIp } = await import("../../supabase/functions/_shared/teamIps");
    const req = (ip: string) => new Request("https://x.test", { headers: { "x-forwarded-for": ip } });
    expect(callerIp(req("2a06:98c0:3600::103"))).toBeNull();
    expect(callerIp(req("179.6.169.1"))).toBe("179.6.169.1");
  });
});
