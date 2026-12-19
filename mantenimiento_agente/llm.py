"""Clasificación opcional con un modelo de lenguaje (API de Anthropic).

Requiere `pip install anthropic` y la variable ANTHROPIC_API_KEY. Si algo
falla (sin red, respuesta inválida...) se usa el clasificador por reglas.
"""
import json
import os

from .clasificador import clasificar
from .modelos import NIVELES, Parte, Resultado

PUNTOS_POR_NIVEL = {"critica": 70, "alta": 40, "media": 20, "baja": 0}

INSTRUCCIONES = (
    "Eres el responsable de mantenimiento de un hotel. Recibes un parte y "
    "respondes SOLO con un JSON: "
    '{"categoria": str, "urgencia": "critica|alta|media|baja", "motivo": str}. '
    "Urgencia crítica: riesgo para las personas (gas, chispas, humo, inundación). "
    "Sube un nivel si la habitación está ocupada y afecta al huésped."
)


def parse_respuesta(texto: str) -> dict:
    """Valida la respuesta del modelo. Lanza ValueError si no es usable."""
    try:
        datos = json.loads(texto)
    except json.JSONDecodeError as e:
        raise ValueError("la respuesta no es JSON") from e
    if not isinstance(datos, dict):
        raise ValueError("se esperaba un objeto JSON")
    if datos.get("urgencia") not in NIVELES:
        raise ValueError("urgencia no válida")
    if not isinstance(datos.get("categoria"), str) or not datos["categoria"].strip():
        raise ValueError("falta la categoría")
    datos["motivo"] = str(datos.get("motivo", "")).strip() or "sin motivo indicado"
    return datos


class ClasificadorLLM:
    def __init__(self, modelo: str | None = None):
        try:
            import anthropic
        except ImportError as e:
            raise RuntimeError("Instala el extra: pip install anthropic") from e
        if not os.environ.get("ANTHROPIC_API_KEY"):
            raise RuntimeError("Falta la variable de entorno ANTHROPIC_API_KEY")
        self._cliente = anthropic.Anthropic()
        self._modelo = modelo or os.environ.get("MODELO_LLM", "claude-sonnet-5-5")

    def clasificar(self, parte: Parte) -> Resultado:
        try:
            msg = self._cliente.messages.create(
                model=self._modelo,
                max_tokens=300,
                system=INSTRUCCIONES,
                messages=[{"role": "user", "content": (
                    f"Ubicación: {parte.ubicacion}\n"
                    f"Habitación ocupada: {'sí' if parte.ocupada else 'no'}\n"
                    f"Parte: {parte.descripcion}"
                )}],
            )
            datos = parse_respuesta(msg.content[0].text)
        except Exception:
            return clasificar(parte)  # respaldo: reglas
        return Resultado(
            parte=parte,
            categoria=datos["categoria"],
            urgencia=datos["urgencia"],
            puntuacion=PUNTOS_POR_NIVEL[datos["urgencia"]],
            motivo=datos["motivo"],
        )
