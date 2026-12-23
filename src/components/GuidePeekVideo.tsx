import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { LazyImg } from "@/components/LazyImg";

const VIDEO_URL = "/videos/patrones-por-dentro.mp4";
const POSTER_URL = "/videos/patrones-por-dentro.webp";

/** Safari (y todo navegador de iPhone/iPad) exige peticiones por rangos (206), que `/videos/` no ofrece. */
const needsFullDownload = () => typeof navigator !== "undefined" && /Apple/i.test(navigator.vendor || "");

/**
 * Video corto (44 s) con las páginas reales de Patrones Especiales.
 * Hasta que el visitante lo toca solo existe la portada (~20 KB, perezosa): el MP4 no se pide.
 */
export function GuidePeekVideo({ className = "" }: { className?: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const blobUrl = useRef<string | null>(null);
  const alive = useRef(true);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
    };
  }, []);

  const start = async () => {
    const video = videoRef.current;
    if (!video || state === "loading") return;
    setState("loading");
    try {
      if (needsFullDownload()) {
        video.load(); // dentro del toque: Safari permite después el play() con sonido
        const res = await fetch(VIDEO_URL);
        if (!res.ok) throw new Error(`video ${res.status}`);
        const blob = await res.blob();
        if (!alive.current) return;
        blobUrl.current = URL.createObjectURL(new Blob([blob], { type: "video/mp4" }));
        video.src = blobUrl.current;
      } else {
        video.src = VIDEO_URL;
      }
      setState("ready");
      // Si el navegador bloquea el inicio, quedan los controles para darle play.
      await video.play().catch(() => undefined);
    } catch {
      if (alive.current) setState("error");
    }
  };

  return (
    <div className={`relative mx-auto aspect-[9/16] w-full max-w-[270px] overflow-hidden rounded-2xl border border-border bg-primary/10 shadow-card md:max-w-[300px] ${className}`}>
      <video
        ref={videoRef}
        controls={state === "ready"}
        controlsList="nodownload noremoteplayback"
        disablePictureInPicture
        playsInline
        preload="none"
        onError={() => state === "ready" && setState("error")}
        onContextMenu={(e) => e.preventDefault()}
        className="absolute inset-0 h-full w-full"
        aria-label="Patrones Especiales por dentro: páginas reales del PDF y los 3 bonos"
      />
      {state !== "ready" && (
        <button type="button" onClick={start} className="absolute inset-0 h-full w-full" aria-label="Ver el video de la guía por dentro">
          <LazyImg src={POSTER_URL} alt="" width={540} height={960} wrapperClassName="absolute inset-0 block" className="h-full w-full object-cover" />
          <span className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl ring-4 ring-white/80">
            {state === "loading" ? (
              <span className="h-7 w-7 animate-spin rounded-full border-4 border-white/40 border-t-white" />
            ) : (
              <Play className="ml-1 h-8 w-8 fill-current" />
            )}
          </span>
          <span role="status" className="absolute inset-x-3 bottom-3 rounded-full bg-black/75 px-3 py-1.5 text-center text-xs font-bold text-white">
            {state === "error" ? "No se pudo cargar. Toca para reintentar" : state === "loading" ? "Cargando video…" : "Ver por dentro · 44 segundos"}
          </span>
        </button>
      )}
    </div>
  );
}
