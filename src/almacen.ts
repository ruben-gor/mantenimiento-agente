import type { Parte } from "./tipos";

/** Dónde guarda la app los datos en el móvil. */
export interface Almacen {
  todos(): Promise<Parte[]>;
  obtener(id: string): Promise<Parte | undefined>;
  guardar(p: Parte): Promise<void>;
  sucios(): Promise<string[]>;
  marcarSucio(id: string): Promise<void>;
  limpiar(id: string): Promise<void>;
  meta<T>(clave: string): Promise<T | undefined>;
  fijarMeta(clave: string, valor: unknown): Promise<void>;
  vaciar(): Promise<void>;
}

/** En memoria: para los tests y como respaldo si el navegador no deja usar IndexedDB. */
export class AlmacenMemoria implements Almacen {
  private partes = new Map<string, Parte>();
  private pendientes = new Set<string>();
  private metas = new Map<string, unknown>();

  async todos() { return [...this.partes.values()].map((p) => structuredClone(p)); }
  async obtener(id: string) { const p = this.partes.get(id); return p ? structuredClone(p) : undefined; }
  async guardar(p: Parte) { this.partes.set(p.id, structuredClone(p)); }
  async sucios() { return [...this.pendientes]; }
  async marcarSucio(id: string) { this.pendientes.add(id); }
  async limpiar(id: string) { this.pendientes.delete(id); }
  async meta<T>(clave: string) { return this.metas.get(clave) as T | undefined; }
  async fijarMeta(clave: string, valor: unknown) { this.metas.set(clave, valor); }
  async vaciar() { this.partes.clear(); this.pendientes.clear(); this.metas.clear(); }
}

const NOMBRE = "mantenimiento";

function abrirDB(): Promise<IDBDatabase> {
  return new Promise((ok, error) => {
    const rq = indexedDB.open(NOMBRE, 1);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      db.createObjectStore("partes", { keyPath: "id" });
      db.createObjectStore("sucios", { keyPath: "id" });
      db.createObjectStore("meta");
    };
    rq.onsuccess = () => ok(rq.result);
    rq.onerror = () => error(rq.error);
  });
}

export class AlmacenIDB implements Almacen {
  constructor(private db: IDBDatabase) {}

  private pedir<T>(tabla: string, modo: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return new Promise((ok, error) => {
      const t = this.db.transaction(tabla, modo);
      const rq = fn(t.objectStore(tabla));
      t.oncomplete = () => ok(rq.result);
      t.onerror = () => error(t.error);
      t.onabort = () => error(t.error);
    });
  }

  todos() { return this.pedir<Parte[]>("partes", "readonly", (s) => s.getAll()); }
  obtener(id: string) { return this.pedir<Parte | undefined>("partes", "readonly", (s) => s.get(id)); }
  async guardar(p: Parte) { await this.pedir("partes", "readwrite", (s) => s.put(p)); }
  async sucios() {
    const filas = await this.pedir<{ id: string }[]>("sucios", "readonly", (s) => s.getAll());
    return filas.map((f) => f.id);
  }
  async marcarSucio(id: string) { await this.pedir("sucios", "readwrite", (s) => s.put({ id })); }
  async limpiar(id: string) { await this.pedir("sucios", "readwrite", (s) => s.delete(id)); }
  meta<T>(clave: string) { return this.pedir<T | undefined>("meta", "readonly", (s) => s.get(clave)); }
  async fijarMeta(clave: string, valor: unknown) { await this.pedir("meta", "readwrite", (s) => s.put(valor, clave)); }
  async vaciar() {
    for (const t of ["partes", "sucios", "meta"]) await this.pedir(t, "readwrite", (s) => s.clear());
  }
}

export async function abrirAlmacen(): Promise<{ almacen: Almacen; persistente: boolean }> {
  try {
    if (typeof indexedDB === "undefined") throw new Error("sin IndexedDB");
    return { almacen: new AlmacenIDB(await abrirDB()), persistente: true };
  } catch {
    return { almacen: new AlmacenMemoria(), persistente: false };
  }
}
