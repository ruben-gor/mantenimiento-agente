import type { Clasificado, Parte, Reincidencia, Urgencia } from "./tipos";

// Mismas reglas que mantenimiento_agente/clasificador.py, para que la app
// clasifique sin conexión.
export const CATEGORIAS: Record<string, string[]> = {
  "fontanería": ["agua", "fuga", "grifo", "ducha", "cisterna", "inodoro", "desague", "atasco", "tuberia", "calentador"],
  "electricidad": ["luz", "bombilla", "enchufe", "chispa", "cuadro", "diferencial", "apagon", "cortocircuito", "cable"],
  "climatización": ["aire acondicionado", "calefaccion", "termostato", "climatizador", "split", "radiador"],
  "ascensor": ["ascensor", "elevador"],
  "gas": ["gas\\b"],
  "mobiliario y cerrajería": ["puerta", "cerradura", "llave", "cama", "armario", "silla", "ventana", "persiana"],
  "piscina y exteriores": ["piscina", "jardin", "terraza", "riego"],
};

// [palabra clave, puntos, motivo]
export const SENALES: [string, number, string][] = [
  ["olor a gas", 70, "posible fuga de gas"], ["fuga de gas", 70, "fuga de gas"],
  ["chispa", 65, "riesgo eléctrico (chispas)"], ["humo", 65, "humo"],
  ["cortocircuito", 60, "cortocircuito"], ["inundacion", 60, "inundación"],
  ["atrapad", 65, "personas atrapadas"], ["sin agua", 35, "sin agua"],
  ["sin luz", 35, "sin luz"], ["apagon", 35, "apagón"],
  ["sin calefaccion", 35, "sin calefacción"], ["fuga", 35, "fuga de agua"],
  ["no cierra", 30, "la puerta no cierra"], ["atasco", 25, "atasco"],
  ["no funciona", 15, "no funciona"], ["gotea", 15, "gotea"],
  ["ruido", 10, "ruido anómalo"], ["averia", 15, "avería"],
];

export const ETIQUETAS: Record<Urgencia, string> = {
  critica: "Crítica", alta: "Alta", media: "Media", baja: "Baja",
};
export const NIVELES: Urgencia[] = ["critica", "alta", "media", "baja"];

export const normalizar = (s: string): string =>
  s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const contiene = (texto: string, clave: string): boolean =>
  new RegExp("\\b" + clave).test(texto);

export const nivelPorPuntos = (p: number): Urgencia =>
  p >= 60 ? "critica" : p >= 35 ? "alta" : p >= 15 ? "media" : "baja";

export function categoria(texto: string): string {
  let mejor = "otros";
  let n = 0;
  for (const [cat, claves] of Object.entries(CATEGORIAS)) {
    const c = claves.filter((k) => contiene(texto, k)).length;
    if (c > n) { mejor = cat; n = c; }
  }
  return mejor;
}

export function clasificar(p: Parte): Clasificado {
  const t = normalizar(p.desc);
  let pts = 0;
  const mot: string[] = [];
  for (const [clave, puntos, motivo] of SENALES) {
    if (contiene(t, clave)) { pts = Math.max(pts, puntos); mot.push(motivo); }
  }
  if (p.ocu) { pts += 15; mot.push("habitación ocupada"); }
  return {
    p, cat: categoria(t), urg: nivelPorPuntos(pts), pts,
    mot: mot.join(", ") || "sin señales de urgencia", vez: 1,
  };
}

/** Averías repetidas por sitio y categoría, y cuántas volvieron tras cerrarse. */
export function reincidencias(todos: Clasificado[]): Reincidencia[] {
  const grupos = new Map<string, Clasificado[]>();
  for (const x of todos) {
    const k = x.p.ubi + "|" + x.cat;
    grupos.set(k, [...(grupos.get(k) ?? []), x]);
  }
  const salida: Reincidencia[] = [];
  for (const lista of grupos.values()) {
    const it = [...lista].sort((a, b) => a.p.fecha.localeCompare(b.p.fecha) || a.p.id.localeCompare(b.p.id));
    const cierres: string[] = [];
    let reab = 0;
    it.forEach((x, i) => {
      x.vez = i + 1;
      if (cierres.some((c) => c <= x.p.fecha)) reab++;
      if (x.p.estado === "cerrado" && x.p.cierre) cierres.push(x.p.cierre);
    });
    if (it.length > 1) salida.push({ ubi: it[0].p.ubi, cat: it[0].cat, veces: it.length, reab, items: it });
  }
  return salida.sort((a, b) => b.reab - a.reab || b.veces - a.veces || a.ubi.localeCompare(b.ubi));
}

export const valoracion = (r: Reincidencia): string =>
  r.reab >= 2 ? "La reparación no se sostiene: revisar la causa"
    : r.reab === 1 ? "Vigilar: la reparación no aguantó"
    : "Aviso repetido, sigue abierta";

export const urgenciaDeReincidencia = (r: Reincidencia): Urgencia =>
  r.reab >= 2 ? "critica" : r.reab === 1 ? "alta" : "media";
