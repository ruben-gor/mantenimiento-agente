import { abrirAlmacen } from "./almacen";
import { iniciar } from "./ui";

async function arrancar(): Promise<void> {
  const { almacen, persistente } = await abrirAlmacen();
  await iniciar(almacen, persistente);

  // El service worker guarda la app en el móvil para abrirla sin conexión.
  if ("serviceWorker" in navigator) {
    try { await navigator.serviceWorker.register("sw.js"); } catch { /* sin HTTPS no se registra */ }
  }
}

void arrancar();
