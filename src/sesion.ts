/** Acceso al servidor: inicio y cierre de sesión y llamadas con la sesión puesta. */

export interface Config {
  url: string; // vacío = el mismo servidor que sirve la app
  token: string; // sesión (no es la contraseña); vacío = sin sesión
  usuario: string;
  rol: string; // "operario" | "responsable" | ""
}

export class ErrorSesion extends Error {}

const base = (url: string): string => url.replace(/\/$/, "");

async function mensaje(r: Response, defecto: string): Promise<string> {
  try {
    const d = (await r.json()) as { detail?: unknown };
    if (typeof d.detail === "string") return d.detail;
  } catch { /* sin cuerpo */ }
  return defecto;
}

/** Entra con usuario y contraseña. La contraseña no se guarda en ningún sitio. */
export async function entrar(
  url: string, usuario: string, clave: string, http: typeof fetch = fetch,
): Promise<Pick<Config, "token" | "usuario" | "rol">> {
  const r = await http(base(url) + "/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usuario, clave }),
  });
  if (!r.ok) throw new Error(await mensaje(r, "No se pudo entrar (" + r.status + ")"));
  const d = (await r.json()) as { token: string; usuario: string; rol: string };
  return { token: d.token, usuario: d.usuario, rol: d.rol };
}

/** Avisa al servidor para que invalide la sesión. Si no hay red, no pasa nada: se borra en el móvil igualmente. */
export async function salir(config: Config, http: typeof fetch = fetch): Promise<void> {
  try {
    await http(base(config.url) + "/api/logout", { method: "POST", headers: cabecera(config) });
  } catch { /* sin conexión */ }
}

export const cabecera = (config: Config): Record<string, string> => ({
  "Content-Type": "application/json",
  Authorization: "Bearer " + config.token,
});

/** Llamada a la API con la sesión. 401 = la sesión ya no vale. */
export async function llamar<T>(
  config: Config, ruta: string, cuerpo?: unknown, http: typeof fetch = fetch,
): Promise<T> {
  const r = await http(base(config.url) + ruta, {
    method: cuerpo === undefined ? "GET" : "POST",
    headers: cabecera(config),
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  if (r.status === 401) throw new ErrorSesion("Sesión caducada. Entra de nuevo en Ajustes");
  if (!r.ok) throw new Error(await mensaje(r, "El servidor respondió " + r.status));
  return (await r.json()) as T;
}
