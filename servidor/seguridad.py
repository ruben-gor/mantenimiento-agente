"""Contraseñas, tokens de sesión y límite de intentos (solo biblioteca estándar)."""
import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque
from typing import Callable

# scrypt: la contraseña nunca se guarda, solo este resumen con sal propia.
_N, _R, _P = 2 ** 14, 8, 1


def hash_clave(clave: str) -> str:
    sal = secrets.token_bytes(16)
    h = hashlib.scrypt(clave.encode(), salt=sal, n=_N, r=_R, p=_P, dklen=32)
    return f"scrypt${_N}${_R}${_P}${sal.hex()}${h.hex()}"


def verificar_clave(clave: str, guardado: str) -> bool:
    try:
        _, n, r, p, sal, esperado = guardado.split("$")
        esperado_b = bytes.fromhex(esperado)
        calculado = hashlib.scrypt(clave.encode(), salt=bytes.fromhex(sal), n=int(n),
                                   r=int(r), p=int(p), dklen=len(esperado_b))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(calculado, esperado_b)


# Para que "usuario que no existe" tarde lo mismo que "contraseña mala".
HASH_FALSO = hash_clave(secrets.token_urlsafe(16))


def nuevo_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """En la base de datos solo se guarda el resumen: un volcado no sirve para entrar."""
    return hashlib.sha256(token.encode()).hexdigest()


def clave_aceptable(clave: str, nombre: str) -> str | None:
    """Devuelve el motivo del rechazo, o None si vale."""
    if len(clave) < 10:
        return "La contraseña debe tener al menos 10 caracteres"
    if len(clave) > 200:
        return "La contraseña es demasiado larga"
    if clave.casefold() == nombre.casefold() or clave.strip() == "":
        return "La contraseña no puede ser el nombre de usuario"
    return None


class LimiteIntentos:
    """Bloquea una clave (usuario o IP) tras demasiados fallos seguidos."""

    def __init__(self, maximo: int, ventana: float, reloj: Callable[[], float] = time.monotonic):
        self.maximo, self.ventana, self.reloj = maximo, ventana, reloj
        self._fallos: dict[str, deque[float]] = defaultdict(deque)

    def _limpiar(self, clave: str) -> deque:
        q = self._fallos[clave]
        limite = self.reloj() - self.ventana
        while q and q[0] <= limite:
            q.popleft()
        if not q:
            self._fallos.pop(clave, None)
            return deque()
        return q

    def segundos_de_espera(self, clave: str) -> int:
        q = self._limpiar(clave)
        if len(q) < self.maximo:
            return 0
        return max(1, int(q[0] + self.ventana - self.reloj()) + 1)

    def fallo(self, clave: str) -> None:
        self._limpiar(clave)
        self._fallos[clave].append(self.reloj())

    def exito(self, clave: str) -> None:
        self._fallos.pop(clave, None)
