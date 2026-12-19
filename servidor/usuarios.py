"""Gestión de usuarios desde la terminal del servidor.

    python -m servidor.usuarios crear Ana --rol responsable
    python -m servidor.usuarios listar
    python -m servidor.usuarios clave Ana
    python -m servidor.usuarios desactivar Ana      (o: activar)

La contraseña se pide por teclado, nunca como argumento (quedaría en el historial).
"""
import argparse
import getpass
import os
import sys
from pathlib import Path

from .almacen import ROLES, Almacen, UsuarioInvalido
from .seguridad import clave_aceptable

RAIZ = Path(__file__).resolve().parent.parent


def _pedir_clave(nombre: str) -> str:
    while True:
        a = getpass.getpass("Contraseña (mínimo 10 caracteres): ")
        motivo = clave_aceptable(a, nombre)
        if motivo:
            print(motivo)
            continue
        if a != getpass.getpass("Repítela: "):
            print("No coinciden")
            continue
        return a


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="servidor.usuarios")
    sub = ap.add_subparsers(dest="orden", required=True)
    c = sub.add_parser("crear")
    c.add_argument("nombre")
    c.add_argument("--rol", choices=ROLES, default="operario")
    sub.add_parser("listar")
    for orden in ("clave", "activar", "desactivar"):
        sub.add_parser(orden).add_argument("nombre")
    args = ap.parse_args(argv)

    almacen = Almacen(os.environ.get("MANT_DB", str(RAIZ / "datos" / "servidor.db")))
    if args.orden == "listar":
        for u in almacen.listar_usuarios():
            print(f'{u["nombre"]:<20} {u["rol"]:<12} {"activo" if u["activo"] else "DESACTIVADO"}')
        return 0
    if args.orden == "crear":
        try:
            almacen.crear_usuario(args.nombre, _pedir_clave(args.nombre), args.rol)
        except UsuarioInvalido as e:
            print(e, file=sys.stderr)
            return 1
        almacen.registrar("(terminal)", "usuario creado", f"{args.nombre} ({args.rol})")
        print("Usuario creado")
        return 0
    if args.orden == "clave":
        ok = almacen.cambiar_clave(args.nombre, _pedir_clave(args.nombre))
    else:
        ok = almacen.poner_activo(args.nombre, args.orden == "activar")
    if not ok:
        print("Usuario no encontrado", file=sys.stderr)
        return 1
    almacen.registrar("(terminal)", f"usuario {args.orden}", args.nombre)
    print("Hecho")
    return 0


if __name__ == "__main__":
    sys.exit(main())
