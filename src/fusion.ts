import type { Parte } from "./tipos";

/** Campos que se fusionan uno a uno. Igual que servidor/fusion.py. */
export const CAMPOS = [
  "c", "fecha", "ubi", "desc", "ocu", "estado", "cierre", "por",
  "dep", "op", "cerr", "ext", "apl", "nota", "del",
] as const;

type Libre = Record<string, unknown>;

/** Devuelve `a` con los campos de `b` que sean más recientes. No modifica ninguno. */
export function fusionar(a: Parte, b: Parte): Parte {
  const r: Parte = { ...a, upd: { ...a.upd } };
  for (const k of CAMPOS) {
    const tb = b.upd[k] ?? 0;
    if (tb > (r.upd[k] ?? 0)) {
      (r as unknown as Libre)[k] = (b as unknown as Libre)[k];
      r.upd[k] = tb;
    }
  }
  return r;
}

/** ¿Tiene `a` algún campo más reciente que `b`? Sirve para saber si hay algo que enviar. */
export function tieneMasNuevo(a: Parte, b: Parte): boolean {
  return CAMPOS.some((k) => (a.upd[k] ?? 0) > (b.upd[k] ?? 0));
}

/** Aplica cambios a un parte y marca la hora de cada campo (siempre creciente). */
export function aplicarCambios(p: Parte, cambios: Partial<Parte>, ahora: number): Parte {
  const r: Parte = { ...p, upd: { ...p.upd } };
  for (const [k, v] of Object.entries(cambios)) {
    if (!(CAMPOS as readonly string[]).includes(k)) continue;
    (r as unknown as Libre)[k] = v;
    r.upd[k] = Math.max(ahora, (p.upd[k] ?? 0) + 1);
  }
  return r;
}

export function nuevoId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function crearParte(
  datos: Partial<Omit<Parte, "upd">> & { desc: string },
  ahora: number,
): Parte {
  const id = datos.id ?? nuevoId();
  const base: Parte = {
    id,
    c: "P-" + id.replace(/[^a-z0-9]/gi, "").slice(0, 4).toUpperCase(),
    fecha: new Date(ahora).toISOString().slice(0, 10),
    ubi: "Sin ubicación",
    desc: "",
    ocu: false,
    estado: "abierto",
    cierre: "",
    por: "", dep: "", op: "",
    cerr: false, ext: false, apl: false,
    nota: "",
    del: false,
    upd: {},
  };
  const p: Parte = { ...base, ...datos, id, upd: {} };
  for (const k of CAMPOS) p.upd[k] = ahora;
  return p;
}
