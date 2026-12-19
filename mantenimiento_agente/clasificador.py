"""Clasificador por reglas: funciona sin conexión y sin claves.

Es la base del agente. El modo con LLM (llm.py) es opcional y, si falla,
se vuelve a este clasificador.
"""
import csv
import re
import unicodedata
from pathlib import Path

from .modelos import Parte, Resultado

# Cada palabra clave es un fragmento de expresión regular que se busca al
# principio de una palabra, así "fuga" también detecta "fugas".
CATEGORIAS = {
    "fontanería": ["agua", "fuga", "grifo", "ducha", "cisterna", "inodoro",
                   "desague", "atasco", "tuberia", "calentador"],
    "electricidad": ["luz", "bombilla", "enchufe", "chispa", "cuadro",
                     "diferencial", "apagon", "cortocircuito", "cable"],
    "climatización": ["aire acondicionado", "calefaccion", "termostato",
                      "climatizador", "split", "radiador"],
    "ascensor": ["ascensor", "elevador"],
    "gas": [r"gas\b"],
    "mobiliario y cerrajería": ["puerta", "cerradura", "llave", "cama",
                                "armario", "silla", "ventana", "persiana"],
    "piscina y exteriores": ["piscina", "jardin", "terraza", "riego"],
}

# (palabra clave, puntos, etiqueta del motivo)
SEÑALES = [
    ("olor a gas", 70, "posible fuga de gas"),
    ("fuga de gas", 70, "fuga de gas"),
    ("chispa", 65, "riesgo eléctrico (chispas)"),
    ("humo", 65, "humo"),
    ("cortocircuito", 60, "cortocircuito"),
    ("inundacion", 60, "inundación"),
    ("atrapad", 65, "personas atrapadas"),
    ("sin agua", 35, "sin agua"),
    ("sin luz", 35, "sin luz"),
    ("apagon", 35, "apagón"),
    ("sin calefaccion", 35, "sin calefacción"),
    ("fuga", 35, "fuga de agua"),
    ("no cierra", 30, "problema de seguridad (no cierra)"),
    ("atasco", 25, "atasco"),
    ("no funciona", 15, "no funciona"),
    ("gotea", 15, "gotea"),
    ("ruido", 10, "ruido anómalo"),
    ("averia", 15, "avería"),
]

PUNTOS_HABITACION_OCUPADA = 15


def normalizar(texto: str) -> str:
    """Minúsculas y sin acentos, para comparar sin depender de cómo se escriba."""
    texto = unicodedata.normalize("NFD", texto.lower())
    return "".join(c for c in texto if unicodedata.category(c) != "Mn")


def nivel_por_puntos(puntos: int) -> str:
    if puntos >= 60:
        return "critica"
    if puntos >= 35:
        return "alta"
    if puntos >= 15:
        return "media"
    return "baja"


def _contiene(texto: str, clave: str) -> bool:
    return re.search(r"\b" + clave, texto) is not None


def clasificar_categoria(descripcion: str) -> str:
    texto = normalizar(descripcion)
    mejor, mejor_n = "otros", 0
    for categoria, claves in CATEGORIAS.items():
        n = sum(1 for c in claves if _contiene(texto, c))
        if n > mejor_n:
            mejor, mejor_n = categoria, n
    return mejor


def clasificar(parte: Parte) -> Resultado:
    texto = normalizar(parte.descripcion)
    puntos = 0
    motivos = []
    for clave, pts, etiqueta in SEÑALES:
        if _contiene(texto, clave):
            puntos = max(puntos, pts)  # manda la señal más grave, no se suman
            motivos.append(etiqueta)
    if parte.ocupada:
        puntos += PUNTOS_HABITACION_OCUPADA
        motivos.append("habitación ocupada")
    return Resultado(
        parte=parte,
        categoria=clasificar_categoria(parte.descripcion),
        urgencia=nivel_por_puntos(puntos),
        puntuacion=puntos,
        motivo=", ".join(motivos) if motivos else "sin señales de urgencia",
    )


def priorizar(resultados: list[Resultado]) -> list[Resultado]:
    """Más urgente primero; a igualdad de puntos, el parte más antiguo."""
    return sorted(resultados, key=lambda r: (-r.puntuacion, r.parte.fecha, r.parte.id))


def cargar_partes(ruta: str | Path) -> list[Parte]:
    partes = []
    with open(ruta, newline="", encoding="utf-8") as f:
        for fila in csv.DictReader(f):
            partes.append(Parte(
                id=fila["id"].strip(),
                fecha=fila["fecha"].strip(),
                ubicacion=fila["ubicacion"].strip(),
                descripcion=fila["descripcion"].strip(),
                ocupada=fila.get("ocupada", "no").strip().lower() in ("si", "sí", "true", "1"),
                estado=(fila.get("estado") or "abierto").strip().lower(),
                fecha_cierre=(fila.get("fecha_cierre") or "").strip(),
                solucion=(fila.get("solucion") or "").strip(),
            ))
    return partes
