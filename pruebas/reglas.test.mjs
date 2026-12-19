import test from "node:test";
import assert from "node:assert/strict";
import { clasificar, reincidencias } from "../build/reglas.js";
import { crearParte } from "../build/fusion.js";

const parte = (desc, extra = {}) => crearParte({ desc, ...extra }, 1);

test("el gas es crítico y el de habitación ocupada puntúa más", () => {
  const libre = clasificar(parte("Olor a gas en la cocina"));
  const ocupada = clasificar(parte("Olor a gas en la cocina", { ocu: true }));
  assert.equal(libre.urg, "critica");
  assert.equal(libre.cat, "gas");
  assert.ok(ocupada.pts > libre.pts);
});

test("una bombilla fundida es baja y 'gasto' no cuenta como gas", () => {
  assert.equal(clasificar(parte("Bombilla fundida")).urg, "baja");
  assert.equal(clasificar(parte("Revisar el gasto de toallas")).cat, "otros");
});

test("los acentos y las mayúsculas no importan", () => {
  assert.equal(clasificar(parte("ASCENSOR con AVERÍA")).cat, "ascensor");
});

test("cuenta las averías que vuelven tras cerrarse", () => {
  const mk = (id, fecha, estado, cierre) =>
    clasificar(crearParte({ id, fecha, ubi: "Cocina", desc: "Fuga de agua bajo el fregadero", estado, cierre }, 1));
  const rs = reincidencias([
    mk("a", "2026-11-10", "cerrado", "2026-11-12"),
    mk("b", "2026-11-25", "cerrado", "2026-11-26"),
    mk("c", "2026-12-04", "abierto", ""),
  ]);
  assert.equal(rs.length, 1);
  assert.equal(rs[0].veces, 3);
  assert.equal(rs[0].reab, 2);
});

test("sin cierre previo no hay reabiertas", () => {
  const mk = (id, fecha) => clasificar(crearParte({ id, fecha, ubi: "Cocina", desc: "Fuga de agua" }, 1));
  const [r] = reincidencias([mk("a", "2026-12-01"), mk("b", "2026-12-02")]);
  assert.equal(r.reab, 0);
});
