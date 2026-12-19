"""Copia de seguridad de la base de datos (segura aunque el servidor esté en marcha).

    python -m servidor.copia                      # guarda en datos/copias/
    python -m servidor.copia --destino /ruta --conservar 14

Programarla a diario, por ejemplo con cron:
    15 3 * * *  cd /ruta/mantenimiento-agente && python -m servidor.copia

La copia contiene los resúmenes de contraseñas: guárdala con los mismos cuidados.
"""
import argparse
import os
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent


def hacer_copia(origen: str, destino: Path, conservar: int = 14) -> Path:
    destino.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(destino, 0o700)
    except OSError:
        pass
    ruta = destino / f"servidor-{datetime.now():%Y%m%d-%H%M%S-%f}.db"
    with sqlite3.connect(origen) as src, sqlite3.connect(ruta) as dst:
        src.backup(dst)
    os.chmod(ruta, 0o600)
    for vieja in sorted(destino.glob("servidor-*.db"))[:-conservar]:
        vieja.unlink()
    return ruta


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="servidor.copia")
    ap.add_argument("--destino", default=str(RAIZ / "datos" / "copias"))
    ap.add_argument("--conservar", type=int, default=14, help="cuántas copias se guardan")
    args = ap.parse_args(argv)
    origen = os.environ.get("MANT_DB", str(RAIZ / "datos" / "servidor.db"))
    if not os.path.exists(origen):
        print("No existe la base de datos:", origen, file=sys.stderr)
        return 1
    print(hacer_copia(origen, Path(args.destino), max(1, args.conservar)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
