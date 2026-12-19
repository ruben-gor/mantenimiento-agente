from pathlib import Path

import pytest

from mantenimiento_agente.clasificador import (
    cargar_partes, clasificar, clasificar_categoria, normalizar, priorizar,
)
from mantenimiento_agente.informe import generar_informe
from mantenimiento_agente.llm import parse_respuesta
from mantenimiento_agente.memoria import Memoria
from mantenimiento_agente.modelos import Parte

DATOS = Path(__file__).parent.parent / "datos" / "partes_ejemplo.csv"


def parte(texto, ocupada=False, id="X", fecha="2026-12-01"):
    return Parte(id, fecha, "Prueba", texto, ocupada)


def test_normalizar_quita_acentos():
    assert normalizar("Ascensor AVERÍA") == "ascensor averia"


def test_gas_es_critico():
    r = clasificar(parte("Olor a gas en la cocina"))
    assert r.urgencia == "critica"
    assert r.categoria == "gas"


def test_bombilla_es_baja():
    assert clasificar(parte("Bombilla fundida")).urgencia == "baja"


def test_ocupada_sube_la_prioridad():
    libre = clasificar(parte("Grifo que gotea"))
    ocupada = clasificar(parte("Grifo que gotea", ocupada=True))
    assert ocupada.puntuacion > libre.puntuacion


def test_no_mezcla_gas_con_gasto():
    assert clasificar_categoria("Revisar el gasto de toallas") == "otros"


def test_priorizar_orden_y_desempate_por_fecha():
    a = clasificar(parte("Bombilla fundida", id="A", fecha="2026-12-05"))
    b = clasificar(parte("Bombilla fundida", id="B", fecha="2026-12-01"))
    c = clasificar(parte("Chispas en el enchufe", id="C"))
    assert [r.parte.id for r in priorizar([a, b, c])] == ["C", "B", "A"]


def test_carga_csv_y_primer_parte_del_dia():
    partes = cargar_partes(DATOS)
    assert len(partes) == 17  # 5 cerrados del historial + 12 abiertos
    abiertos = [p for p in partes if p.estado == "abierto"]
    assert len(abiertos) == 12
    ordenados = priorizar([clasificar(p) for p in abiertos])
    assert ordenados[0].parte.id == "P002"  # gas con habitación ocupada
    assert "# Informe de mantenimiento" in generar_informe(ordenados)


def _memoria_de_ejemplo():
    mem = Memoria()
    for p in cargar_partes(DATOS):
        mem.registrar(clasificar(p))
    return mem


def test_reincidencias_de_la_cocina():
    rs = {(r.ubicacion, r.categoria): r for r in _memoria_de_ejemplo().reincidencias()}
    cocina = rs[("Cocina", "fontanería")]
    assert (cocina.veces, cocina.reabiertas) == (3, 2)
    assert "no se sostiene" in cocina.valoracion


def test_habitacion_que_vuelve_tras_cerrarse():
    rs = {(r.ubicacion, r.categoria): r for r in _memoria_de_ejemplo().reincidencias()}
    h305 = rs[("Habitación 305", "fontanería")]
    assert (h305.veces, h305.reabiertas) == (2, 1)


def test_sin_reabiertas_si_nunca_se_cerro():
    mem = Memoria()
    mem.registrar(clasificar(parte("Fuga de agua", id="A", fecha="2026-12-01")))
    mem.registrar(clasificar(parte("Fuga de agua", id="B", fecha="2026-12-02")))
    (r,) = mem.reincidencias()
    assert (r.veces, r.reabiertas) == (2, 0)


def test_cerrar_parte_y_reabrir():
    mem = Memoria()
    mem.registrar(clasificar(parte("Fuga de agua", id="A", fecha="2026-12-01")))
    assert mem.cerrar("A", "2026-12-02", "Cambio de junta")
    mem.registrar(clasificar(parte("Fuga de agua", id="B", fecha="2026-12-10")))
    (r,) = mem.reincidencias()
    assert r.reabiertas == 1
    assert not mem.cerrar("NOEXISTE", "2026-12-02")


def test_informe_incluye_averias_que_se_repiten():
    mem = _memoria_de_ejemplo()
    informe = generar_informe([], reincidencias=mem.reincidencias())
    assert "## Averías que se repiten" in informe
    assert "| Cocina | fontanería | 3 | 2 |" in informe


def test_parse_respuesta_valida():
    d = parse_respuesta('{"categoria": "gas", "urgencia": "critica", "motivo": "olor"}')
    assert d["urgencia"] == "critica"


@pytest.mark.parametrize("texto", [
    "no es json",
    '["lista"]',
    '{"categoria": "gas", "urgencia": "urgentisima"}',
    '{"urgencia": "alta"}',
])
def test_parse_respuesta_invalida(texto):
    with pytest.raises(ValueError):
        parse_respuesta(texto)
