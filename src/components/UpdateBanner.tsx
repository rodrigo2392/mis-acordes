import { Download, FolderOpen, RefreshCw, X } from "lucide-react";
import type { UpdatesControl } from "./useUpdates";

export function UpdateBanner({
  updates,
  offline,
}: {
  updates: UpdatesControl;
  offline: boolean;
}) {
  const { status } = updates;
  if (!updates.bannerVisible || !status?.release) return null;
  const downloading = status.phase === "downloading";
  const ready = status.phase === "ready";
  const percent = Math.min(
    100,
    Math.floor((100 * status.downloaded_bytes) / status.release.size),
  );
  return (
    <section
      className="update-banner"
      aria-label="Actualización de Mis Acordes"
    >
      <Download size={21} aria-hidden="true" />
      <div className="update-banner-copy">
        <strong>
          Nueva versión {status.release.version}
          {ready ? " descargada" : " disponible"}
        </strong>
        <p role="status" aria-live="polite">
          {ready
            ? "Cierra Mis Acordes y extrae el paquete para actualizar."
            : offline
              ? "Descarga pausada mientras estás sin conexión."
              : downloading
                ? "Descargando en segundo plano. Puedes seguir trabajando."
                : (status.error ?? "Descarga la actualización desde GitHub.")}
        </p>
        {downloading && !offline && (
          <progress
            max={status.release.size}
            value={status.downloaded_bytes}
            aria-label="Progreso de descarga de la actualización"
          />
        )}
      </div>
      {ready ? (
        <button className="button" onClick={() => void updates.openFolder()}>
          <FolderOpen size={17} /> Abrir carpeta
        </button>
      ) : downloading ? (
        <span className="update-percent" aria-hidden="true">
          {percent}%
        </span>
      ) : (
        <button
          className="button"
          disabled={offline || status.phase === "checking"}
          onClick={() => void updates.download()}
        >
          {status.error ? <RefreshCw size={17} /> : <Download size={17} />}
          {status.error ? "Reintentar descarga" : "Descargar"}
        </button>
      )}
      <button
        className="icon-button"
        aria-label="Ocultar aviso de actualización"
        onClick={updates.dismissBanner}
      >
        <X size={18} />
      </button>
    </section>
  );
}
