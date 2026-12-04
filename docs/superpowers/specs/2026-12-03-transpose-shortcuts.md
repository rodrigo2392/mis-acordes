# Transposición visible de acordes

La petición es subir o bajar todos los acordes de una canción a la vez. Se reutiliza la transposición por canción ya autorizada e implementada en `2026-12-02-practice-suite.md`; este cambio hace accesible su control sin desplegar Herramientas.

Se añade una barra «Transponer acordes» con bajar/subir un semitono, desplazamiento actual y «Restablecer». Conserva el rango de −12 a +12, cejilla y preferencia de bemoles. El cambio se refleja inmediatamente en hoja, secuencia, acorde actual y diagramas. «Guardar práctica» y sus errores quedan visibles aunque Herramientas esté cerrado; se mantiene un solo guardado para todos los ajustes.

Se conserva el criterio existente: audio, editor, JSON y análisis originales; exportaciones de guía con transposición guardada. Restablecer cambia solo la transposición a cero. Con cejilla se indica el traste para explicar las posiciones mostradas. Botones accesibles por teclado, límites deshabilitados y sin dependencias nuevas.

Alternativas: mantener únicamente el selector escondido no resuelve el acceso directo; sustituir los acordes originales perdería el ajuste reversible. Se eligen accesos al mismo estado de práctica. Implementación sobre el árbol integrado actual, sin separar ni revertir cambios de otras sesiones.

Verificación: recorrido nativo de práctica con Herramientas cerrado, ambos sentidos, límites, sincronización con selector y cejilla, guardado/reapertura y datos originales intactos. Repetir pruebas frontend/Rust/empaquetado y recorridos nativos principal y banco sobre la release canónica.
