"""API de sincronización (FastAPI + SQLite) con cuentas por usuario.

Primer arranque:
    python -m servidor.usuarios crear Ana --rol responsable     # pide la contraseña
    uvicorn servidor.app:crear_app --factory --port 8000

Sirve también la app web de la carpeta `app/`, así que móvil y API comparten
origen y no hace falta configurar CORS. Ponlo detrás de HTTPS (ver README).
"""
import os
import re
import time
from pathlib import Path
from typing import Callable

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field

from .ayuda import Asistente
from .almacen import ROLES, Almacen, SinPermiso, UsuarioInvalido
from .seguridad import HASH_FALSO, LimiteIntentos, clave_aceptable, verificar_clave

RAIZ = Path(__file__).resolve().parent.parent
MAX_PARTES_POR_PETICION = 500
MAX_CUERPO = 2_000_000  # bytes
NOMBRE_USUARIO = r"^[\w][\w .\-]{1,39}$"

CABECERAS = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; connect-src 'self' https:; manifest-src 'self'; worker-src 'self'; "
        "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}


class ParteIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=64)
    c: str = Field(default="", max_length=32)
    fecha: str = Field(default="", max_length=10)
    ubi: str = Field(default="", max_length=200)
    desc: str = Field(default="", max_length=1000)
    ocu: bool = False
    estado: str = Field(default="abierto", pattern="^(abierto|cerrado)$")
    cierre: str = Field(default="", max_length=10)
    por: str = Field(default="", max_length=100)
    dep: str = Field(default="", max_length=100)
    op: str = Field(default="", max_length=100)
    cerr: bool = False
    ext: bool = False
    apl: bool = False
    nota: str = Field(default="", max_length=1000)
    # "del" es palabra reservada de Python: se acepta con el alias.
    eliminado: bool = Field(default=False, alias="del")
    upd: dict[str, int] = Field(default_factory=dict)


class SyncIn(BaseModel):
    desde: int = Field(default=0, ge=0)
    partes: list[ParteIn] = Field(default_factory=list, max_length=MAX_PARTES_POR_PETICION)


class LoginIn(BaseModel):
    usuario: str = Field(min_length=1, max_length=60)
    clave: str = Field(min_length=1, max_length=200)


class UsuarioIn(BaseModel):
    usuario: str = Field(pattern=NOMBRE_USUARIO)
    clave: str = Field(min_length=1, max_length=200)
    rol: str = "operario"


class AyudaIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)


class EstadoIn(BaseModel):
    activo: bool


def _a_dict(p: ParteIn) -> dict:
    d = p.model_dump(by_alias=False)
    d["del"] = d.pop("eliminado")
    return d


def crear_app(ruta_db: str | None = None, carpeta_app: str | Path | None = None,
              reloj: Callable[[], float] = time.time,
              reloj_limite: Callable[[], float] = time.monotonic,
              asistente: Asistente | None = None) -> FastAPI:
    almacen = Almacen(ruta_db or os.environ.get("MANT_DB", str(RAIZ / "datos" / "servidor.db")), reloj)
    por_usuario = LimiteIntentos(maximo=5, ventana=900, reloj=reloj_limite)
    por_ip = LimiteIntentos(maximo=30, ventana=900, reloj=reloj_limite)
    asistente = asistente or Asistente()
    tope_usuario = int(os.environ.get("MANT_IA_TOPE_USUARIO", "30"))
    tope_total = int(os.environ.get("MANT_IA_TOPE_TOTAL", "200"))
    app = FastAPI(title="Mantenimiento: sincronización", docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def seguridad(request: Request, siguiente):
        largo = request.headers.get("content-length", "")
        if largo.isdigit() and int(largo) > MAX_CUERPO:
            resp = JSONResponse({"detail": "Petición demasiado grande"}, status_code=413)
        else:
            resp = await siguiente(request)
        resp.headers.update(CABECERAS)
        if request.url.path.startswith("/api/"):
            resp.headers["Cache-Control"] = "no-store"
        if request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https":
            resp.headers["Strict-Transport-Security"] = "max-age=31536000"
        return resp

    def token_de(authorization: str) -> str:
        partes = authorization.split(" ", 1)
        return partes[1].strip() if len(partes) == 2 and partes[0].lower() == "bearer" else ""

    def usuario_actual(authorization: str = Header(default="")) -> dict:
        usuario = almacen.sesion(token_de(authorization)) if token_de(authorization) else None
        if usuario is None:
            raise HTTPException(401, "Sesión no válida o caducada")
        return usuario

    def responsable(usuario: dict = Depends(usuario_actual)) -> dict:
        if usuario["rol"] != "responsable":
            raise HTTPException(403, "Solo para responsables")
        return usuario

    @app.get("/api/salud")
    def salud() -> dict:
        return {"ok": True}

    @app.post("/api/login")
    def login(datos: LoginIn, request: Request) -> dict:
        ip = request.client.host if request.client else "?"
        llave = datos.usuario.strip().casefold()
        espera = max(por_ip.segundos_de_espera(ip), por_usuario.segundos_de_espera(llave))
        if espera:
            raise HTTPException(429, "Demasiados intentos. Espera unos minutos",
                                headers={"Retry-After": str(espera)})
        u = almacen.obtener_usuario(datos.usuario)
        valido = verificar_clave(datos.clave, u["clave"] if u else HASH_FALSO)
        if not (u and u["activo"] and valido):
            por_ip.fallo(ip)
            por_usuario.fallo(llave)
            almacen.registrar(datos.usuario.strip(), "acceso fallido")
            raise HTTPException(401, "Usuario o contraseña incorrectos")
        por_usuario.exito(llave)
        token, caduca = almacen.abrir_sesion(u["nombre"])
        almacen.registrar(u["nombre"], "acceso")
        return {"token": token, "usuario": u["nombre"], "rol": u["rol"], "caduca": caduca}

    @app.post("/api/logout")
    def logout(authorization: str = Header(default=""), usuario: dict = Depends(usuario_actual)) -> dict:
        almacen.cerrar_sesion(token_de(authorization))
        return {"ok": True}

    @app.get("/api/yo")
    def yo(usuario: dict = Depends(usuario_actual)) -> dict:
        return usuario

    @app.post("/api/sync")
    def sync(peticion: SyncIn, usuario: dict = Depends(usuario_actual)) -> dict:
        try:
            rev, partes = almacen.sincronizar(usuario, peticion.desde, [_a_dict(p) for p in peticion.partes])
        except SinPermiso as e:
            raise HTTPException(403, str(e))
        return {"rev": rev, "partes": partes}

    @app.post("/api/ayuda")
    def ayuda(datos: AyudaIn, usuario: dict = Depends(usuario_actual)) -> dict:
        """Sugerencias de la IA para un parte. Solo orienta: manda el protocolo del hotel."""
        if not asistente.disponible():
            raise HTTPException(503, "La ayuda con IA no está activada en este servidor")
        parte = almacen.obtener_parte(datos.id)
        if parte is None:
            raise HTTPException(404, "Parte no encontrado: sincroniza primero")
        if not almacen.usar_ia(usuario["nombre"], tope_usuario, tope_total):
            raise HTTPException(429, "Límite diario de consultas con IA alcanzado")
        try:
            res = asistente.consultar(parte, almacen.partes_del_sitio(parte.get("ubi", ""), parte["id"]))
        except Exception:
            raise HTTPException(502, "La IA no ha respondido bien. Prueba de nuevo")
        almacen.registrar(usuario["nombre"], "ayuda IA", parte.get("c", ""))
        return res

    # ---------- administración (solo responsables) ----------
    @app.get("/api/usuarios")
    def usuarios(_: dict = Depends(responsable)) -> list[dict]:
        return almacen.listar_usuarios()

    @app.post("/api/usuarios", status_code=201)
    def crear_usuario(datos: UsuarioIn, admin: dict = Depends(responsable)) -> dict:
        if datos.rol not in ROLES:
            raise HTTPException(422, "Rol no válido")
        motivo = clave_aceptable(datos.clave, datos.usuario)
        if motivo:
            raise HTTPException(422, motivo)
        try:
            almacen.crear_usuario(datos.usuario, datos.clave, datos.rol)
        except UsuarioInvalido as e:
            raise HTTPException(409, str(e))
        almacen.registrar(admin["nombre"], "usuario creado", f"{datos.usuario} ({datos.rol})")
        return {"usuario": datos.usuario, "rol": datos.rol}

    @app.post("/api/usuarios/{nombre}/estado")
    def estado_usuario(nombre: str, datos: EstadoIn, admin: dict = Depends(responsable)) -> dict:
        if nombre.strip().casefold() == admin["nombre"].casefold() and not datos.activo:
            raise HTTPException(400, "No puedes desactivarte a ti mismo")
        if not almacen.poner_activo(nombre, datos.activo):
            raise HTTPException(404, "Usuario no encontrado")
        almacen.registrar(admin["nombre"], "usuario activado" if datos.activo else "usuario desactivado", nombre)
        return {"ok": True}

    @app.get("/api/registro")
    def registro(limite: int = Query(100, ge=1, le=500), _: dict = Depends(responsable)) -> list[dict]:
        return almacen.registro_reciente(limite)

    carpeta = Path(carpeta_app) if carpeta_app else RAIZ / "app"
    if carpeta.is_dir():
        app.mount("/", StaticFiles(directory=carpeta, html=True), name="app")
    return app
