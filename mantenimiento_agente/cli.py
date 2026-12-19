"""Línea de comandos: python -m mantenimiento_agente partes.csv"""
import argparse
import sys

from .clasificador import cargar_partes, clasificar, priorizar
from .informe import generar_informe
from .memoria import Memoria


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="mantenimiento_agente",
        description="Clasifica y prioriza partes de mantenimiento de un hotel.",
    )
    ap.add_argument("csv", help="CSV con columnas: id,fecha,ubicacion,descripcion,ocupada"
                                "[,estado,fecha_cierre,solucion]")
    ap.add_argument("--llm", action="store_true",
                    help="usar un modelo de lenguaje (requiere ANTHROPIC_API_KEY)")
    ap.add_argument("--memoria", metavar="ARCHIVO.db",
                    help="guardar el historial en este archivo SQLite (por defecto, solo en memoria)")
    ap.add_argument("--plan", type=int, default=5, help="tamaño del plan del día")
    args = ap.parse_args(argv)

    partes = cargar_partes(args.csv)
    if args.llm:
        from .llm import ClasificadorLLM
        try:
            clasificador = ClasificadorLLM().clasificar
        except RuntimeError as e:
            print(f"Error: {e}", file=sys.stderr)
            return 1
    else:
        clasificador = clasificar

    memoria = Memoria(args.memoria or ":memory:")
    resultados = []
    for p in partes:
        # Los partes ya cerrados se clasifican con reglas: no gastan llamadas al modelo.
        r = clasificador(p) if p.estado == "abierto" else clasificar(p)
        memoria.registrar(r)
        resultados.append(r)

    abiertos = priorizar([r for r in resultados if r.parte.estado == "abierto"])
    sys.stdout.write(generar_informe(abiertos, args.plan, memoria.reincidencias()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
