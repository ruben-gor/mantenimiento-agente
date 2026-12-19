"""Base de datos SQLite: partes, usuarios, sesiones y registro de cambios."""
import json
import os
import sqlite3
import threading
import time
from typing import Callable

from .fusion import CAMPOS, fusionar
from .seguridad import hash_clave, hash_token, nuevo_token

ROLES = ("operario", "responsable")
DIAS_SESION = 30
MAX_REGISTRO = 20000


class SinPermiso(Exception):
    pass


class UsuarioInvalido(Exception):
    pass


def _llave(nombre: str) -> str:
    return nombre.strip().casefold()


class Almacen:
    """Cada cambio de un parte sube un contador global (`rev`) que permite a
    cada móvil pedir solo lo nuevo desde su última sincronización."""

    def __init__(self, ruta: str, reloj: Callable[[], float] = time.time):
        self.reloj = reloj
        nuevo = ruta != ":memory:" and not os.path.exists(ruta)
        self._db = sqlite3.connect(ruta, check_same_thread=False)
        if nuevo:
            try:
                os.chmod(ruta, 0o600)  # solo el usuario del servidor puede leerla
            except OSError:
                pass
        self._cerrojo = threading.Lock()
        self._db.executescript("""
            CREATE TABLE IF NOT EXISTS partes (
                id TEXT PRIMARY KEY, datos TEXT NOT NULL, rev INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS idx_rev ON partes(rev);
            CREATE TABLE IF NOT EXISTS usuarios (
                llave TEXT PRIMARY KEY, nombre TEXT NOT NULL, clave TEXT NOT NULL,
                rol TEXT NOT NULL CHECK (rol IN ('operario','responsable')),
                activo INTEGER NOT NULL DEFAULT 1, creado INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS sesiones (
                hash TEXT PRIMARY KEY, usuario TEXT NOT NULL, caduca INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS registro (
                id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL,
                usuario TEXT NOT NULL, accion TEXT NOT NULL, detalle TEXT NOT NULL DEFAULT '');
            CREATE TABLE IF NOT EXISTS uso_ia (
                dia TEXT NOT NULL, usuario TEXT NOT NULL, n INTEGER NOT NULL,
                PRIMARY KEY (dia, usuario));
        """)
        self._db.commit()

    # ---------- registro ----------
    def _anotar(self, usuario: str, accion: str, detalle: str = "") -> None:
        self._db.execute("INSERT INTO registro (ts, usuario, accion, detalle) VALUES (?,?,?,?)",
                         (int(self.reloj()), usuario[:60], accion, detalle[:300]))

    def registrar(self, usuario: str, accion: str, detalle: str = "") -> None:
        with self._cerrojo:
            self._anotar(usuario, accion, detalle)
            self._db.execute("DELETE FROM registro WHERE id <= (SELECT MAX(id) FROM registro) - ?",
                             (MAX_REGISTRO,))
            self._db.commit()

    def registro_reciente(self, limite: int = 100) -> list[dict]:
        with self._cerrojo:
            filas = self._db.execute(
                "SELECT ts, usuario, accion, detalle FROM registro ORDER BY id DESC LIMIT ?",
                (limite,)).fetchall()
        return [{"ts": f[0], "usuario": f[1], "accion": f[2], "detalle": f[3]} for f in filas]

    # ---------- usuarios ----------
    def crear_usuario(self, nombre: str, clave: str, rol: str) -> None:
        nombre = nombre.strip()
        if rol not in ROLES:
            raise UsuarioInvalido("Rol no válido")
        with self._cerrojo:
            if self._db.execute("SELECT 1 FROM usuarios WHERE llave=?", (_llave(nombre),)).fetchone():
                raise UsuarioInvalido("Ese usuario ya existe")
            self._db.execute(
                "INSERT INTO usuarios (llave, nombre, clave, rol, activo, creado) VALUES (?,?,?,?,1,?)",
                (_llave(nombre), nombre, hash_clave(clave), rol, int(self.reloj())))
            self._db.commit()

    def obtener_usuario(self, nombre: str) -> dict | None:
        with self._cerrojo:
            f = self._db.execute(
                "SELECT nombre, clave, rol, activo FROM usuarios WHERE llave=?", (_llave(nombre),)).fetchone()
        return {"nombre": f[0], "clave": f[1], "rol": f[2], "activo": bool(f[3])} if f else None

    def listar_usuarios(self) -> list[dict]:
        with self._cerrojo:
            filas = self._db.execute(
                "SELECT nombre, rol, activo FROM usuarios ORDER BY llave").fetchall()
        return [{"nombre": f[0], "rol": f[1], "activo": bool(f[2])} for f in filas]

    def _revocar(self, nombre: str) -> None:
        self._db.execute("DELETE FROM sesiones WHERE usuario=?", (_llave(nombre),))

    def cambiar_clave(self, nombre: str, clave: str) -> bool:
        with self._cerrojo:
            c = self._db.execute("UPDATE usuarios SET clave=? WHERE llave=?",
                                 (hash_clave(clave), _llave(nombre)))
            self._revocar(nombre)  # al cambiar la contraseña se cierran sus sesiones
            self._db.commit()
            return c.rowcount > 0

    def poner_activo(self, nombre: str, activo: bool) -> bool:
        with self._cerrojo:
            c = self._db.execute("UPDATE usuarios SET activo=? WHERE llave=?",
                                 (int(activo), _llave(nombre)))
            if not activo:
                self._revocar(nombre)
            self._db.commit()
            return c.rowcount > 0

    # ---------- sesiones ----------
    def abrir_sesion(self, nombre: str) -> tuple[str, int]:
        token, caduca = nuevo_token(), int(self.reloj()) + DIAS_SESION * 86400
        with self._cerrojo:
            self._db.execute("DELETE FROM sesiones WHERE caduca < ?", (int(self.reloj()),))
            self._db.execute("INSERT INTO sesiones (hash, usuario, caduca) VALUES (?,?,?)",
                             (hash_token(token), _llave(nombre), caduca))
            self._db.commit()
        return token, caduca

    def sesion(self, token: str) -> dict | None:
        with self._cerrojo:
            f = self._db.execute(
                "SELECT u.nombre, u.rol FROM sesiones s JOIN usuarios u ON u.llave = s.usuario "
                "WHERE s.hash=? AND s.caduca > ? AND u.activo = 1",
                (hash_token(token), int(self.reloj()))).fetchone()
        return {"nombre": f[0], "rol": f[1]} if f else None

    def cerrar_sesion(self, token: str) -> None:
        with self._cerrojo:
            self._db.execute("DELETE FROM sesiones WHERE hash=?", (hash_token(token),))
            self._db.commit()

    # ---------- partes ----------
    def _rev_actual(self) -> int:
        return self._db.execute("SELECT COALESCE(MAX(rev), 0) FROM partes").fetchone()[0]

    def sincronizar(self, usuario: dict, desde: int, partes: list[dict]) -> tuple[int, list[dict]]:
        """Fusiona lo recibido y devuelve lo nuevo. Solo un responsable puede borrar partes.
        Si algo falla no se guarda nada de esta petición."""
        puede_borrar = usuario["rol"] == "responsable"
        with self._cerrojo:
            try:
                rev = self._rev_actual()
                for entrante in partes:
                    fila = self._db.execute(
                        "SELECT datos FROM partes WHERE id=?", (entrante["id"],)).fetchone()
                    actual = json.loads(fila[0]) if fila else None
                    final = entrante if actual is None else fusionar(actual, entrante)
                    if final == actual:
                        continue  # no aporta nada nuevo: no sube la revisión
                    if final.get("del") and not (actual or {}).get("del") and not puede_borrar:
                        raise SinPermiso("Solo un responsable puede quitar partes")
                    rev += 1
                    self._db.execute(
                        "INSERT OR REPLACE INTO partes (id, datos, rev) VALUES (?,?,?)",
                        (final["id"], json.dumps(final, ensure_ascii=False), rev))
                    if actual is None:
                        self._anotar(usuario["nombre"], "parte nuevo", f'{final.get("c", "")} {final.get("ubi", "")}')
                    else:
                        campos = [k for k in CAMPOS if actual.get(k) != final.get(k)]
                        self._anotar(usuario["nombre"], "parte editado",
                                     f'{final.get("c", "")}: {", ".join(campos)}')
                self._db.commit()
            except Exception:
                self._db.rollback()
                raise
            filas = self._db.execute(
                "SELECT datos FROM partes WHERE rev > ? ORDER BY rev", (desde,)).fetchall()
            return rev, [json.loads(f[0]) for f in filas]

    # ---------- ayuda con IA ----------
    def obtener_parte(self, id: str) -> dict | None:
        with self._cerrojo:
            f = self._db.execute("SELECT datos FROM partes WHERE id=?", (id,)).fetchone()
        p = json.loads(f[0]) if f else None
        return None if p is None or p.get("del") else p

    def partes_del_sitio(self, ubi: str, excluir: str, limite: int = 5) -> list[dict]:
        """Otros partes de la misma ubicación (los más recientes), para dar contexto."""
        with self._cerrojo:
            filas = self._db.execute("SELECT datos FROM partes ORDER BY rev DESC").fetchall()
        res = []
        for (d,) in filas:
            p = json.loads(d)
            if p["id"] != excluir and not p.get("del") and p.get("ubi", "").casefold() == ubi.casefold():
                res.append(p)
        res.sort(key=lambda p: p.get("fecha", ""), reverse=True)
        return res[:limite]

    def usar_ia(self, usuario: str, tope_usuario: int, tope_total: int) -> bool:
        """Cuenta una consulta de hoy. False si se pasa de alguno de los topes (y no la cuenta)."""
        dia = time.strftime("%Y-%m-%d", time.localtime(self.reloj()))
        with self._cerrojo:
            propio = self._db.execute(
                "SELECT n FROM uso_ia WHERE dia=? AND usuario=?", (dia, _llave(usuario))).fetchone()
            total = self._db.execute("SELECT COALESCE(SUM(n),0) FROM uso_ia WHERE dia=?", (dia,)).fetchone()[0]
            if (propio[0] if propio else 0) >= tope_usuario or total >= tope_total:
                return False
            self._db.execute(
                "INSERT INTO uso_ia (dia, usuario, n) VALUES (?,?,1) "
                "ON CONFLICT(dia, usuario) DO UPDATE SET n = n + 1", (dia, _llave(usuario)))
            self._db.execute("DELETE FROM uso_ia WHERE dia < date(?, '-30 day')", (dia,))
            self._db.commit()
        return True
