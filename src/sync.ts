import type { Almacen } from "./almacen";
import { fusionar, tieneMasNuevo } from "./fusion";
import { llamar, type Config } from "./sesion";
import type { Parte } from "./tipos";

export type { Config };

export interface Resultado {
  enviados: number;
  recibidos: number;
}

/**
 * Sincroniza con el servidor:
 *  1. envía los partes con cambios pendientes,
 *  2. recibe lo que haya cambiado en el servidor desde la última vez,
 *  3. fusiona campo a campo (gana el cambio más reciente de cada campo).
 * Si falla la red, no se pierde nada: los cambios siguen pendientes.
 */
export async function sincronizar(
  almacen: Almacen,
  config: Config,
  http: typeof fetch = fetch,
): Promise<Resultado> {
  if (!config.token) throw new Error("Falta iniciar sesión");

  const ids = await almacen.sucios();
  const enviados: Parte[] = [];
  for (const id of ids) {
    const p = await almacen.obtener(id);
    if (p) enviados.push(p);
  }
  const desde = (await almacen.meta<number>("desde")) ?? 0;

  const datos = await llamar<{ rev: number; partes: Parte[] }>(
    config, "/api/sync", { desde, partes: enviados }, http);

  // Lo enviado ya está en el servidor, salvo que se haya cambiado mientras tanto.
  for (const p of enviados) {
    const actual = await almacen.obtener(p.id);
    if (!actual || !tieneMasNuevo(actual, p)) await almacen.limpiar(p.id);
  }
  // Lo recibido se fusiona con lo local.
  for (const remoto of datos.partes) {
    const local = await almacen.obtener(remoto.id);
    const final = local ? fusionar(local, remoto) : remoto;
    await almacen.guardar(final);
    if (local && tieneMasNuevo(final, remoto)) await almacen.marcarSucio(final.id);
  }
  await almacen.fijarMeta("desde", datos.rev);
  return { enviados: enviados.length, recibidos: datos.partes.length };
}
