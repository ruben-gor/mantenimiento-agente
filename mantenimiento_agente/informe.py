"""Generación del informe diario en Markdown."""
from collections import Counter

from .modelos import NIVELES, Reincidencia, Resultado

ETIQUETAS = {"critica": "CRÍTICA", "alta": "Alta", "media": "Media", "baja": "Baja"}


def generar_informe(ordenados: list[Resultado], max_plan: int = 5,
                    reincidencias: list[Reincidencia] | None = None) -> str:
    cuenta = Counter(r.urgencia for r in ordenados)
    lineas = ["# Informe de mantenimiento", ""]
    lineas.append(f"Partes analizados: **{len(ordenados)}**  ")
    lineas.append(" · ".join(f"{ETIQUETAS[n]}: {cuenta.get(n, 0)}" for n in NIVELES))
    lineas += ["", f"## Plan del día (los {max_plan} más urgentes)", ""]
    for i, r in enumerate(ordenados[:max_plan], 1):
        lineas.append(
            f"{i}. **{r.parte.ubicacion}** ({r.categoria}, {ETIQUETAS[r.urgencia]}): "
            f"{r.parte.descripcion} — _{r.motivo}_"
        )
    if reincidencias:
        lineas += ["", "## Averías que se repiten", "",
                   "| Ubicación | Categoría | Veces | Volvió tras cerrarse | Valoración |",
                   "|---|---|---|---|---|"]
        for x in reincidencias:
            lineas.append(f"| {x.ubicacion} | {x.categoria} | {x.veces} | "
                          f"{x.reabiertas} | {x.valoracion} |")
    lineas += ["", "## Todos los partes", "",
               "| Id | Ubicación | Categoría | Urgencia | Motivo |",
               "|---|---|---|---|---|"]
    for r in ordenados:
        lineas.append(
            f"| {r.parte.id} | {r.parte.ubicacion} | {r.categoria} | "
            f"{ETIQUETAS[r.urgencia]} | {r.motivo} |"
        )
    return "\n".join(lineas) + "\n"
