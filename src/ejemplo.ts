import { crearParte } from "./fusion";
import type { Parte } from "./tipos";

// Datos de ejemplo, todos ficticios. Llevan marca de tiempo 1 y un id fijo:
// cargarlos dos veces no duplica nada y cualquier cambio real los sustituye.
type Fila = [string, string, string, string, boolean, "abierto" | "cerrado", string, Partial<Parte>];

const FILAS: Fila[] = [
  ["H001", "2026-11-10", "Cocina", "Fuga de agua bajo el fregadero", false, "cerrado", "2026-11-12", { por: "Sara", dep: "Cocina", op: "Marcos" }],
  ["H002", "2026-11-25", "Cocina", "Fuga de agua en el desagüe del fregadero", false, "cerrado", "2026-11-26", { por: "Sara", dep: "Cocina", op: "Marcos" }],
  ["H003", "2026-11-18", "Habitación 305", "Grifo de la ducha que gotea", false, "cerrado", "2026-11-19", { por: "Ana", dep: "Pisos", op: "Lucía" }],
  ["H004", "2026-11-20", "Habitación 118", "Sin agua caliente en la ducha", true, "cerrado", "2026-11-21", { por: "Ana", dep: "Pisos", op: "Marcos" }],
  ["H005", "2026-11-28", "Habitación 402", "El aire acondicionado no funciona", true, "cerrado", "2026-11-29", { por: "Ana", dep: "Pisos", op: "Lucía" }],
  ["P001", "2026-12-01", "Habitación 101", "Bombilla fundida en el baño", false, "abierto", "", { por: "Ana", dep: "Pisos" }],
  ["P002", "2026-12-01", "Habitación 214", "Olor a gas en la cocina del apartamento", true, "abierto", "", { por: "Ana", dep: "Pisos", op: "Marcos", cerr: true, nota: "Habitación cerrada hasta revisar la instalación de gas" }],
  ["P003", "2026-12-02", "Piscina", "El riego del jardín no funciona", false, "abierto", "", { por: "Luis", dep: "Dirección", apl: true, nota: "Se arregla en la temporada de invierno" }],
  ["P004", "2026-12-02", "Habitación 305", "Grifo de la ducha que gotea", true, "abierto", "", { por: "Ana", dep: "Pisos" }],
  ["P005", "2026-12-02", "Ascensor 2", "Ascensor con ruido al subir", false, "abierto", "", { por: "Pablo", dep: "Recepción", ext: true, nota: "Empresa de ascensores: revisión del motor" }],
  ["P006", "2026-12-03", "Habitación 118", "Sin agua caliente en la ducha", true, "abierto", "", { por: "Ana", dep: "Pisos", op: "Marcos" }],
  ["P007", "2026-12-03", "Recepción", "Enchufe con chispas al conectar el ordenador", false, "abierto", "", { por: "Pablo", dep: "Recepción", op: "Lucía" }],
  ["P008", "2026-12-03", "Habitación 220", "La puerta no cierra bien", true, "abierto", "", { por: "Pablo", dep: "Recepción" }],
  ["P009", "2026-12-04", "Cocina", "Fuga de agua bajo el fregadero", false, "abierto", "", { por: "Sara", dep: "Cocina", op: "Marcos", ext: true, nota: "Fontanero externo: revisar el desagüe general" }],
  ["P010", "2026-12-04", "Habitación 402", "El aire acondicionado no funciona", true, "abierto", "", { por: "Ana", dep: "Pisos", op: "Lucía", cerr: true }],
  ["P011", "2026-12-04", "Terraza", "Silla de la terraza rota", false, "abierto", "", { por: "Sara", dep: "Restaurante", apl: true, nota: "Esperar al cierre de temporada" }],
  ["P012", "2026-12-05", "Pasillo planta 1", "Apagón en la planta", false, "abierto", "", { por: "Luis", dep: "Dirección", op: "Lucía" }],
];

export function partesDeEjemplo(): Parte[] {
  return FILAS.map(([c, fecha, ubi, desc, ocu, estado, cierre, extra]) =>
    crearParte({ id: "demo-" + c, c, fecha, ubi, desc, ocu, estado, cierre, ...extra }, 1));
}
