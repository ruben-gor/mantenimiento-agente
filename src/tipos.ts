export type Estado = "abierto" | "cerrado";
export type Urgencia = "critica" | "alta" | "media" | "baja";

/** Un parte de mantenimiento. `upd` guarda cuándo se cambió cada campo (ms). */
export interface Parte {
  id: string;
  c: string; // código corto visible
  fecha: string; // AAAA-MM-DD
  ubi: string;
  desc: string;
  ocu: boolean; // habitación ocupada
  estado: Estado;
  cierre: string;
  por: string; // quién lo reportó
  dep: string; // departamento
  op: string; // operario que lo gestiona
  cerr: boolean; // habitación cerrada (fuera de servicio)
  ext: boolean; // avería para empresa externa
  apl: boolean; // aplazada a invierno
  nota: string;
  del: boolean; // marca de borrado
  upd: Record<string, number>;
}

export interface Clasificado {
  p: Parte;
  cat: string;
  urg: Urgencia;
  pts: number;
  mot: string;
  vez: number;
}

export interface Reincidencia {
  ubi: string;
  cat: string;
  veces: number;
  reab: number;
  items: Clasificado[];
}
