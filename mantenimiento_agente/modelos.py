"""Modelos de datos del proyecto."""
from dataclasses import dataclass

NIVELES = ("critica", "alta", "media", "baja")


@dataclass(frozen=True)
class Parte:
    """Un parte de mantenimiento tal y como lo escribe el personal."""

    id: str
    fecha: str
    ubicacion: str
    descripcion: str
    ocupada: bool = False
    estado: str = "abierto"  # abierto | cerrado
    fecha_cierre: str = ""
    solucion: str = ""


@dataclass(frozen=True)
class Resultado:
    """Parte ya clasificado y puntuado."""

    parte: Parte
    categoria: str
    urgencia: str
    puntuacion: int
    motivo: str


@dataclass(frozen=True)
class Reincidencia:
    """Avería que se repite en el mismo sitio y categoría."""

    ubicacion: str
    categoria: str
    veces: int
    reabiertas: int  # veces que volvió a aparecer después de cerrarse
    ultima_fecha: str

    @property
    def valoracion(self) -> str:
        if self.reabiertas >= 2:
            return "La reparación no se sostiene: revisar la causa"
        if self.reabiertas == 1:
            return "Vigilar: la reparación no aguantó"
        return "Aviso repetido, sigue abierta"
