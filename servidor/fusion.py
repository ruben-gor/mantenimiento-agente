"""Fusión de partes por campo: gana el cambio más reciente de cada campo.

Es la misma regla que usa la app (src/fusion.ts), para que el móvil y el
servidor lleguen siempre al mismo resultado aunque los cambios se hayan hecho
sin conexión y lleguen en distinto orden.
"""
from copy import deepcopy

CAMPOS = ("c", "fecha", "ubi", "desc", "ocu", "estado", "cierre", "por",
          "dep", "op", "cerr", "ext", "apl", "nota", "del")


def fusionar(a: dict, b: dict) -> dict:
    """Devuelve a con los campos de b que sean más recientes. No modifica a ni b."""
    r = deepcopy(a)
    r.setdefault("upd", {})
    for k in CAMPOS:
        tb = b.get("upd", {}).get(k, 0)
        if tb > r["upd"].get(k, 0):
            r[k] = b[k]
            r["upd"][k] = tb
    return r
