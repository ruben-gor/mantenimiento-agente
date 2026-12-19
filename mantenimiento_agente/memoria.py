"""Memoria del agente: historial de partes en SQLite.

Solo guarda datos técnicos (ubicación, avería, cómo se cerró). No guarda
nombres ni datos de huéspedes.
"""
import sqlite3

from .modelos import Reincidencia, Resultado

ESQUEMA = """
CREATE TABLE IF NOT EXISTS partes (
    id           TEXT PRIMARY KEY,
    fecha        TEXT NOT NULL,
    ubicacion    TEXT NOT NULL,
    categoria    TEXT NOT NULL,
    urgencia     TEXT NOT NULL,
    descripcion  TEXT NOT NULL,
    estado       TEXT NOT NULL DEFAULT 'abierto',
    fecha_cierre TEXT NOT NULL DEFAULT '',
    solucion     TEXT NOT NULL DEFAULT ''
)
"""


class Memoria:
    def __init__(self, ruta: str = ":memory:"):
        self._db = sqlite3.connect(ruta)
        self._db.row_factory = sqlite3.Row
        self._db.execute(ESQUEMA)

    def registrar(self, r: Resultado) -> None:
        """Guarda un parte. Si el id ya existe, lo actualiza."""
        p = r.parte
        self._db.execute(
            "INSERT OR REPLACE INTO partes VALUES (?,?,?,?,?,?,?,?,?)",
            (p.id, p.fecha, p.ubicacion, r.categoria, r.urgencia,
             p.descripcion, p.estado, p.fecha_cierre, p.solucion),
        )
        self._db.commit()

    def cerrar(self, parte_id: str, fecha_cierre: str, solucion: str = "") -> bool:
        cur = self._db.execute(
            "UPDATE partes SET estado='cerrado', fecha_cierre=?, solucion=? WHERE id=?",
            (fecha_cierre, solucion, parte_id),
        )
        self._db.commit()
        return cur.rowcount > 0

    def historial(self, ubicacion: str) -> list[sqlite3.Row]:
        return self._db.execute(
            "SELECT * FROM partes WHERE ubicacion=? ORDER BY fecha, id", (ubicacion,)
        ).fetchall()

    def reincidencias(self, minimo: int = 2) -> list[Reincidencia]:
        """Averías repetidas por ubicación y categoría.

        Una parte cuenta como "reabierta" si aparece después de que otra
        anterior del mismo sitio y categoría ya se hubiera cerrado.
        """
        filas = self._db.execute("SELECT * FROM partes ORDER BY fecha, id").fetchall()
        grupos: dict[tuple[str, str], list[sqlite3.Row]] = {}
        for f in filas:
            grupos.setdefault((f["ubicacion"], f["categoria"]), []).append(f)

        salida = []
        for (ubicacion, categoria), items in grupos.items():
            if len(items) < minimo:
                continue
            cierres: list[str] = []
            reabiertas = 0
            for f in items:
                if any(c <= f["fecha"] for c in cierres):
                    reabiertas += 1
                if f["estado"] == "cerrado" and f["fecha_cierre"]:
                    cierres.append(f["fecha_cierre"])
            salida.append(Reincidencia(ubicacion, categoria, len(items),
                                       reabiertas, items[-1]["fecha"]))
        return sorted(salida, key=lambda r: (-r.reabiertas, -r.veces, r.ubicacion))
