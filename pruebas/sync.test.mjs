import test from "node:test";
import assert from "node:assert/strict";
import { AlmacenMemoria } from "../build/almacen.js";
import { aplicarCambios, crearParte, fusionar } from "../build/fusion.js";
import { sincronizar } from "../build/sync.js";
import { ErrorSesion, entrar, llamar, salir } from "../build/sesion.js";

const CONFIG = { url: "http://servidor", token: "t", usuario: "Ana", rol: "operario" };

/** Servidor falso en memoria que fusiona igual que el real. */
function servidorFalso() {
  const partes = new Map();
  let rev = 0;
  const cambios = new Map();
  const http = async (_url, init) => {
    const cab = init.headers["Authorization"];
    if (cab !== "Bearer t") return new Response(JSON.stringify({ detail: "Sesión no válida" }), { status: 401 });
    const { desde, partes: entrantes } = JSON.parse(init.body);
    for (const e of entrantes) {
      const actual = partes.get(e.id);
      const final = actual ? fusionar(actual, e) : e;
      if (JSON.stringify(final) !== JSON.stringify(actual)) {
        partes.set(e.id, final);
        cambios.set(e.id, ++rev);
      }
    }
    const lista = [...partes.values()].filter((p) => cambios.get(p.id) > desde);
    return new Response(JSON.stringify({ rev, partes: lista }), { status: 200 });
  };
  return { http, partes };
}

test("fusionar: gana el cambio más reciente de cada campo", () => {
  const base = crearParte({ id: "a", desc: "Fuga" }, 100);
  const conOperario = aplicarCambios(base, { op: "Marcos" }, 200);
  const conNota = aplicarCambios(base, { nota: "Pedir pieza" }, 300);
  const viejo = aplicarCambios(base, { op: "Lucía" }, 150);
  const r = fusionar(fusionar(conOperario, conNota), viejo);
  assert.equal(r.op, "Marcos");
  assert.equal(r.nota, "Pedir pieza");
});

test("aplicarCambios no modifica el original y los tiempos siempre crecen", () => {
  const base = crearParte({ id: "a", desc: "Fuga" }, 1000);
  const r = aplicarCambios(base, { op: "Marcos" }, 500); // reloj atrasado
  assert.equal(base.op, "");
  assert.ok(r.upd.op > base.upd.op);
});

test("sin conexión no se pierde nada: los cambios siguen pendientes", async () => {
  const alm = new AlmacenMemoria();
  const p = crearParte({ id: "a", desc: "Fuga" }, 100);
  await alm.guardar(p);
  await alm.marcarSucio("a");
  const sinRed = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(() => sincronizar(alm, CONFIG, sinRed));
  assert.deepEqual(await alm.sucios(), ["a"]);
});

test("dos móviles sincronizan a través del servidor", async () => {
  const { http } = servidorFalso();
  const movilA = new AlmacenMemoria();
  const movilB = new AlmacenMemoria();

  const p = crearParte({ id: "a", desc: "Fuga de agua", ubi: "Cocina" }, 100);
  await movilA.guardar(p);
  await movilA.marcarSucio("a");
  assert.deepEqual(await sincronizar(movilA, CONFIG, http), { enviados: 1, recibidos: 1 });
  assert.deepEqual(await movilA.sucios(), []);

  await sincronizar(movilB, CONFIG, http);
  assert.equal((await movilB.obtener("a")).ubi, "Cocina");

  // B asigna operario sin conexión; A pone una nota. Después ambos sincronizan.
  await movilB.guardar(aplicarCambios(await movilB.obtener("a"), { op: "Marcos" }, 200));
  await movilB.marcarSucio("a");
  await movilA.guardar(aplicarCambios(await movilA.obtener("a"), { nota: "Pedir pieza" }, 300));
  await movilA.marcarSucio("a");
  await sincronizar(movilB, CONFIG, http);
  await sincronizar(movilA, CONFIG, http);
  await sincronizar(movilB, CONFIG, http);

  for (const m of [movilA, movilB]) {
    const final = await m.obtener("a");
    assert.equal(final.op, "Marcos");
    assert.equal(final.nota, "Pedir pieza");
  }
});

test("sesión caducada: error de sesión y nada se pierde", async () => {
  const { http } = servidorFalso();
  const alm = new AlmacenMemoria();
  await alm.guardar(crearParte({ id: "a", desc: "Fuga" }, 1));
  await alm.marcarSucio("a");
  await assert.rejects(() => sincronizar(alm, { ...CONFIG, token: "malo" }, http), ErrorSesion);
  assert.deepEqual(await alm.sucios(), ["a"]);
});

test("un cambio hecho durante la sincronización sigue pendiente", async () => {
  const { http } = servidorFalso();
  const alm = new AlmacenMemoria();
  await alm.guardar(crearParte({ id: "a", desc: "Fuga" }, 100));
  await alm.marcarSucio("a");
  const lento = async (u, init) => {
    const r = await http(u, init);
    // mientras "viaja" la petición, el operario edita
    await alm.guardar(aplicarCambios(await alm.obtener("a"), { op: "Lucía" }, 900));
    return r;
  };
  await sincronizar(alm, CONFIG, lento);
  assert.deepEqual(await alm.sucios(), ["a"]);
});

test("entrar: devuelve la sesión y nunca guarda ni reenvía la contraseña", async () => {
  let visto;
  const http = async (url, init) => {
    visto = { url, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({ token: "abc", usuario: "Ana", rol: "responsable", caduca: 1 }), { status: 200 });
  };
  const s = await entrar("http://servidor/", "Ana", "mi-clave-larga", http);
  assert.deepEqual(s, { token: "abc", usuario: "Ana", rol: "responsable" });
  assert.equal(visto.url, "http://servidor/api/login");
  assert.ok(!JSON.stringify(s).includes("mi-clave-larga"));
});

test("entrar: muestra el motivo del servidor si falla", async () => {
  const http = async () => new Response(JSON.stringify({ detail: "Demasiados intentos. Espera unos minutos" }), { status: 429 });
  await assert.rejects(() => entrar("", "Ana", "x", http), /Demasiados intentos/);
});

test("salir: sin conexión no falla", async () => {
  const http = async () => { throw new TypeError("sin red"); };
  await salir(CONFIG, http);
});

test("llamar: 401 es ErrorSesion y otros fallos llevan el motivo", async () => {
  const mal = (status, detail) => async () => new Response(JSON.stringify({ detail }), { status });
  await assert.rejects(() => llamar(CONFIG, "/api/yo", undefined, mal(401, "x")), ErrorSesion);
  await assert.rejects(() => llamar(CONFIG, "/api/usuarios", { a: 1 }, mal(403, "Solo para responsables")), /Solo para responsables/);
});
