import sqlite3

import pytest
from fastapi.testclient import TestClient

from servidor.almacen import Almacen
from servidor.app import crear_app
from servidor.copia import hacer_copia
from servidor.fusion import fusionar
from servidor.seguridad import LimiteIntentos, hash_clave, verificar_clave

CLAVE = "clave-larga-123"


def parte(id="a1", **campos):
    """Parte completo; cada campo recibe la marca de tiempo ts (por defecto 100)."""
    ts = campos.pop("ts", 100)
    base = {"id": id, "c": "P-1", "fecha": "2026-12-01", "ubi": "Cocina", "desc": "Fuga de agua",
            "ocu": False, "estado": "abierto", "cierre": "", "por": "", "dep": "", "op": "",
            "cerr": False, "ext": False, "apl": False, "nota": "", "del": False}
    base.update(campos)
    base["upd"] = {k: ts for k in base if k not in ("id", "upd")}
    return base


class Reloj:
    def __init__(self):
        self.t = 1_800_000_000.0

    def __call__(self):
        return self.t


@pytest.fixture
def reloj():
    return Reloj()


@pytest.fixture
def ctx(tmp_path, reloj):
    ruta = str(tmp_path / "t.db")
    almacen = Almacen(ruta, reloj)
    almacen.crear_usuario("Ana", CLAVE, "responsable")
    almacen.crear_usuario("Marcos", CLAVE, "operario")
    app = crear_app(ruta, carpeta_app=tmp_path / "no-existe", reloj=reloj, reloj_limite=reloj)
    return TestClient(app), ruta, reloj


def entrar(cliente, usuario="Ana", clave=CLAVE):
    r = cliente.post("/api/login", json={"usuario": usuario, "clave": clave})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}


def sync(cliente, cab, desde=0, partes=()):
    r = cliente.post("/api/sync", json={"desde": desde, "partes": list(partes)}, headers=cab)
    assert r.status_code == 200, r.text
    return r.json()


# ---------- acceso ----------
def test_salud_no_pide_sesion(ctx):
    assert ctx[0].get("/api/salud").json() == {"ok": True}


def test_sin_sesion_o_con_sesion_falsa(ctx):
    c = ctx[0]
    assert c.post("/api/sync", json={}).status_code == 401
    assert c.post("/api/sync", json={}, headers={"Authorization": "Bearer inventado"}).status_code == 401
    assert c.post("/api/sync", json={}, headers={"Authorization": "inventado"}).status_code == 401


def test_login_correcto_devuelve_rol(ctx):
    r = ctx[0].post("/api/login", json={"usuario": "marcos", "clave": CLAVE})  # sin importar mayúsculas
    assert r.status_code == 200
    assert r.json()["usuario"] == "Marcos" and r.json()["rol"] == "operario"


def test_login_malo_da_el_mismo_error_exista_o_no_el_usuario(ctx):
    c = ctx[0]
    a = c.post("/api/login", json={"usuario": "Ana", "clave": "mala"})
    b = c.post("/api/login", json={"usuario": "NoExiste", "clave": "mala"})
    assert a.status_code == b.status_code == 401 and a.json() == b.json()


def test_tras_cinco_fallos_se_bloquea_aunque_luego_acierte(ctx):
    c, _, reloj = ctx
    for _ in range(5):
        assert c.post("/api/login", json={"usuario": "Ana", "clave": "mala"}).status_code == 401
    r = c.post("/api/login", json={"usuario": "Ana", "clave": CLAVE})
    assert r.status_code == 429 and int(r.headers["Retry-After"]) > 0
    reloj.t += 901  # pasada la ventana vuelve a dejar entrar
    assert c.post("/api/login", json={"usuario": "Ana", "clave": CLAVE}).status_code == 200


def test_la_sesion_caduca_y_se_puede_cerrar(ctx):
    c, _, reloj = ctx
    cab = entrar(c)
    assert c.get("/api/yo", headers=cab).json()["nombre"] == "Ana"
    assert c.post("/api/logout", headers=cab).status_code == 200
    assert c.get("/api/yo", headers=cab).status_code == 401
    cab = entrar(c)
    reloj.t += 31 * 86400
    assert c.get("/api/yo", headers=cab).status_code == 401


def test_desactivar_un_usuario_cierra_sus_sesiones(ctx):
    c = ctx[0]
    admin, op = entrar(c, "Ana"), entrar(c, "Marcos")
    assert c.post("/api/usuarios/Marcos/estado", json={"activo": False}, headers=admin).status_code == 200
    assert c.get("/api/yo", headers=op).status_code == 401
    assert c.post("/api/login", json={"usuario": "Marcos", "clave": CLAVE}).status_code == 401
    c.post("/api/usuarios/Marcos/estado", json={"activo": True}, headers=admin)
    assert c.post("/api/login", json={"usuario": "Marcos", "clave": CLAVE}).status_code == 200


def test_las_contrasenas_no_se_guardan_ni_en_claro_ni_las_sesiones(ctx):
    c, ruta, _ = ctx
    r = c.post("/api/login", json={"usuario": "Ana", "clave": CLAVE})
    token = r.json()["token"]
    volcado = "\n".join(sqlite3.connect(ruta).iterdump())
    assert CLAVE not in volcado and token not in volcado
    assert "scrypt$" in volcado


def test_hash_con_sal_distinta_cada_vez():
    a, b = hash_clave("abcdefghij"), hash_clave("abcdefghij")
    assert a != b and verificar_clave("abcdefghij", a) and not verificar_clave("otra", a)
    assert not verificar_clave("x", "formato-roto")


# ---------- roles ----------
def test_un_operario_no_administra(ctx):
    c = ctx[0]
    op = entrar(c, "Marcos")
    assert c.get("/api/usuarios", headers=op).status_code == 403
    assert c.get("/api/registro", headers=op).status_code == 403
    assert c.post("/api/usuarios", json={"usuario": "Luis", "clave": CLAVE}, headers=op).status_code == 403


def test_el_responsable_crea_usuarios_con_contrasena_decente(ctx):
    c = ctx[0]
    admin = entrar(c, "Ana")
    assert c.post("/api/usuarios", json={"usuario": "Luis", "clave": "corta"}, headers=admin).status_code == 422
    assert c.post("/api/usuarios", json={"usuario": "Luis", "clave": CLAVE, "rol": "dios"}, headers=admin).status_code == 422
    assert c.post("/api/usuarios", json={"usuario": "Luis", "clave": CLAVE}, headers=admin).status_code == 201
    assert c.post("/api/usuarios", json={"usuario": "luis", "clave": CLAVE}, headers=admin).status_code == 409
    assert {u["nombre"] for u in c.get("/api/usuarios", headers=admin).json()} == {"Ana", "Marcos", "Luis"}
    assert "clave" not in str(c.get("/api/usuarios", headers=admin).json())
    assert c.post("/api/usuarios/Ana/estado", json={"activo": False}, headers=admin).status_code == 400


def test_solo_un_responsable_puede_quitar_partes(ctx):
    c = ctx[0]
    admin, op = entrar(c, "Ana"), entrar(c, "Marcos")
    sync(c, op, partes=[parte("a1", ts=100)])
    borrado = {**parte("a1"), "del": True, "upd": {"del": 500}}
    r = c.post("/api/sync", json={"partes": [borrado]}, headers=op)
    assert r.status_code == 403
    assert sync(c, op)["partes"][0]["del"] is False  # no se aplicó nada
    sync(c, admin, partes=[borrado])
    assert sync(c, op)["partes"][0]["del"] is True


def test_un_operario_puede_sincronizar_un_parte_ya_borrado_por_otro(ctx):
    c = ctx[0]
    admin, op = entrar(c, "Ana"), entrar(c, "Marcos")
    sync(c, admin, partes=[{**parte("a1", ts=100), "del": True, "upd": {**parte("a1")["upd"], "del": 500}}])
    # el móvil del operario tiene el borrado y además un cambio suyo más nuevo en otro campo
    copia = {**parte("a1", ts=100), "del": True, "nota": "x", "upd": {**parte("a1")["upd"], "del": 500, "nota": 900}}
    assert c.post("/api/sync", json={"partes": [copia]}, headers=op).status_code == 200


# ---------- sincronización ----------
def test_un_movil_sube_y_otro_baja(ctx):
    c = ctx[0]
    cab = entrar(c)
    assert sync(c, cab, partes=[parte("a1")])["rev"] == 1
    r2 = sync(c, cab, desde=0)
    assert [p["id"] for p in r2["partes"]] == ["a1"]
    assert sync(c, cab, desde=r2["rev"])["partes"] == []


def test_gana_el_cambio_mas_reciente_de_cada_campo(ctx):
    c = ctx[0]
    cab = entrar(c)
    sync(c, cab, partes=[parte("a1", ts=100)])
    sync(c, cab, partes=[{**parte("a1", ts=100), "op": "Marcos", "upd": {"op": 200}}])
    sync(c, cab, partes=[{**parte("a1", ts=100), "nota": "Pedir pieza", "upd": {"nota": 300}}])
    sync(c, cab, partes=[{**parte("a1", ts=100), "op": "Lucía", "upd": {"op": 150}}])
    (p,) = sync(c, cab)["partes"]
    assert p["op"] == "Marcos" and p["nota"] == "Pedir pieza"


def test_un_envio_repetido_no_sube_la_revision(ctx):
    c = ctx[0]
    cab = entrar(c)
    sync(c, cab, partes=[parte("a1")])
    assert sync(c, cab, partes=[parte("a1")])["rev"] == 1


def test_rechaza_peticiones_mal_formadas_o_enormes(ctx):
    c = ctx[0]
    cab = entrar(c)
    assert c.post("/api/sync", json={"partes": [parte(f"p{i}") for i in range(501)]}, headers=cab).status_code == 422
    assert c.post("/api/sync", json={"partes": [{**parte("a1"), "estado": "inventado"}]}, headers=cab).status_code == 422
    grande = c.post("/api/sync", content=b"x" * 2_100_000, headers={**cab, "Content-Type": "application/json"})
    assert grande.status_code == 413


# ---------- registro ----------
def test_el_registro_anota_quien_cambio_que_sin_guardar_contenido(ctx):
    c = ctx[0]
    admin, op = entrar(c, "Ana"), entrar(c, "Marcos")
    sync(c, op, partes=[parte("a1", ubi="Hab. 118", nota="dato privado")])
    sync(c, op, partes=[{**parte("a1", ts=100), "op": "Marcos", "upd": {"op": 200}}])
    c.post("/api/login", json={"usuario": "Ana", "clave": "mala"})
    reg = c.get("/api/registro", headers=admin).json()
    acciones = [(r["usuario"], r["accion"]) for r in reg]
    assert ("Marcos", "parte nuevo") in acciones
    assert ("Marcos", "parte editado") in acciones
    assert ("Ana", "acceso fallido") in acciones
    editado = next(r for r in reg if r["accion"] == "parte editado")
    assert "op" in editado["detalle"]
    assert "dato privado" not in str(reg)  # las notas no van al registro


# ---------- cabeceras y copia ----------
def test_cabeceras_de_seguridad(ctx):
    c = ctx[0]
    r = c.get("/api/salud")
    assert "script-src 'self'" in r.headers["content-security-policy"]
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert r.headers["cache-control"] == "no-store"
    assert "strict-transport-security" not in r.headers
    r = c.get("/api/salud", headers={"X-Forwarded-Proto": "https"})
    assert "strict-transport-security" in r.headers
    assert c.get("/docs").status_code == 404 and c.get("/openapi.json").status_code == 404


def test_copia_de_seguridad_y_rotacion(ctx, tmp_path):
    _, ruta, _ = ctx
    destino = tmp_path / "copias"
    for _ in range(3):
        copia = hacer_copia(ruta, destino, conservar=2)
    assert len(list(destino.glob("servidor-*.db"))) == 2
    assert sqlite3.connect(copia).execute("SELECT COUNT(*) FROM usuarios").fetchone()[0] == 2


def test_limite_de_intentos_se_limpia_con_el_tiempo():
    t = [0.0]
    lim = LimiteIntentos(2, 10, reloj=lambda: t[0])
    lim.fallo("a"); lim.fallo("a")
    assert lim.segundos_de_espera("a") > 0
    t[0] = 11
    assert lim.segundos_de_espera("a") == 0


def test_fusionar_no_modifica_los_originales():
    a, b = parte("a1", ts=100), {**parte("a1"), "op": "Marcos", "upd": {"op": 200}}
    antes = (dict(a), dict(b))
    r = fusionar(a, b)
    assert r["op"] == "Marcos" and (a, b) == (dict(antes[0]), dict(antes[1]))


# ---------- ayuda con IA ----------
class ClienteFalso:
    """Imita al cliente de Anthropic sin llamar a nada."""
    def __init__(self, texto):
        self.texto, self.visto = texto, []
        self.messages = self

    def create(self, **kw):
        self.visto.append(kw)
        if isinstance(self.texto, Exception):
            raise self.texto
        return type("M", (), {"content": [type("T", (), {"text": self.texto})()]})()


RESPUESTA = ('{"causas":["Junta gastada"],"pasos":["Cierra la llave de paso","Cambia la junta"],'
             '"herramientas":["llave inglesa"],"seguridad":"Corta el agua antes","externo":false,"extra":"x"}')


def _ctx_ia(tmp_path, reloj, cliente, nombre="ia.db"):
    from servidor.ayuda import Asistente
    ruta = str(tmp_path / nombre)
    a = Almacen(ruta, reloj)
    a.crear_usuario("Marcos", CLAVE, "operario")
    app = crear_app(ruta, carpeta_app=tmp_path / "x", reloj=reloj, reloj_limite=reloj,
                    asistente=Asistente(cliente=cliente))
    return TestClient(app)


def test_ayuda_ia_usa_solo_datos_tecnicos_y_el_historial(tmp_path, reloj):
    cli = ClienteFalso(RESPUESTA)
    c = _ctx_ia(tmp_path, reloj, cli)
    cab = entrar(c, "Marcos")
    sync(c, cab, partes=[
        parte("viejo", ubi="Hab. 118", desc="Gotea el grifo", estado="cerrado", cierre="2026-11-02", fecha="2026-11-01"),
        parte("a1", ubi="Hab. 118", desc="Fuga bajo el lavabo", por="Lucía Pérez", op="Marcos",
              nota="llamar a Fontaneros Sur", ocu=True)])
    r = c.post("/api/ayuda", json={"id": "a1"}, headers=cab)
    assert r.status_code == 200
    assert r.json()["pasos"][0] == "Cierra la llave de paso" and "extra" not in r.json()
    enviado = cli.visto[0]["messages"][0]["content"]
    assert "Fuga bajo el lavabo" in enviado and "Gotea el grifo" in enviado and "cerrado el 2026-11-02" in enviado
    for privado in ("Lucía", "Fontaneros", "Marcos"):
        assert privado not in enviado
    assert "DATOS" in cli.visto[0]["system"]


def test_ayuda_ia_sin_clave_con_parte_inexistente_o_sin_sesion(tmp_path, reloj, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    c = _ctx_ia(tmp_path, reloj, None)
    cab = entrar(c, "Marcos")
    assert c.post("/api/ayuda", json={"id": "a1"}, headers=cab).status_code == 503
    assert c.post("/api/ayuda", json={"id": "a1"}).status_code == 401
    c2 = _ctx_ia(tmp_path, reloj, ClienteFalso(RESPUESTA), "otra.db")
    assert c2.post("/api/ayuda", json={"id": "no-existe"}, headers=entrar(c2, "Marcos")).status_code == 404


def test_ayuda_ia_respuesta_mala_o_caida_da_502_y_se_cuenta_la_consulta(tmp_path, reloj):
    for i, texto in enumerate(("no es json", RuntimeError("sin red"))):
        c = _ctx_ia(tmp_path, reloj, ClienteFalso(texto), f"mala{i}.db")
        cab = entrar(c, "Marcos")
        sync(c, cab, partes=[parte("a1")])
        assert c.post("/api/ayuda", json={"id": "a1"}, headers=cab).status_code == 502


def test_ayuda_ia_tope_diario_por_usuario(tmp_path, reloj, monkeypatch):
    monkeypatch.setenv("MANT_IA_TOPE_USUARIO", "2")
    c = _ctx_ia(tmp_path, reloj, ClienteFalso(RESPUESTA))
    cab = entrar(c, "Marcos")
    sync(c, cab, partes=[parte("a1")])
    assert [c.post("/api/ayuda", json={"id": "a1"}, headers=cab).status_code for _ in range(3)] == [200, 200, 429]
    reloj.t += 86400  # al día siguiente vuelve a funcionar
    assert c.post("/api/ayuda", json={"id": "a1"}, headers=cab).status_code == 200


def test_parse_respuesta_ia_acepta_bloque_de_codigo_y_rechaza_vacios():
    from servidor.ayuda import parse_respuesta
    assert parse_respuesta("```json\n" + RESPUESTA + "\n```")["causas"] == ["Junta gastada"]
    with pytest.raises(ValueError):
        parse_respuesta('{"causas":[],"pasos":[]}')
