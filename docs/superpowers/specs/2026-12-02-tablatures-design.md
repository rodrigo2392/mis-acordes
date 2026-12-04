# Tablaturas experimentales integradas

Alcance autorizado: integrar el prototipo probado en Mis Acordes, todo local, interfaz simple y correcciones manuales persistentes. La instrucción posterior del usuario aplaza cualquier actualización de `release/`; esta etapa solo prepara y verifica el código y una compilación de desarrollo.

## Decisiones de integración

- Una vista «Tablaturas · experimental» en la canción usa el reproductor existente; no añade otro reproductor permanente ni invade la hoja de letra/acordes.
- Botón para detectar solos y generar notas, y opción de generar el tramo A–B. Límite experimental explícito de diez minutos por canción, afinación estándar, 22 trastes. Progreso y cancelación reutilizan el trabajo único de la aplicación.
- Vista de seis cuerdas con tiempos, selección de nota y seguimiento que se pausa al desplazar manualmente; respeta reducción de movimiento y mantiene el foco. Edición de altura, tiempo, cuerda/traste, inserción/eliminación de nota y regiones manuales. Guardado explícito y protección de borradores al navegar/cerrar.
- Notas y regiones originales separadas de correcciones. Contador de revisión propio, persistencia transaccional y mezcla de respuestas IPC independientes. Reanalizar acordes no pisa tablaturas. Regenerar para el mismo audio conserva las correcciones; cambiar realmente el audio las conserva en el historial anterior y evita aplicarlas a una fuente distinta.
- Exportaciones TXT, MIDI y JSON toman la versión efectiva, incluidas correcciones guardadas. El audio sigue siendo original, con escucha opcional de la guitarra preparada usando el mismo reloj; transposición de acordes no cambia las notas de la tablatura.
- Runtime opcional en carpeta seleccionable desde Ajustes, preparado de forma explícita. Python y modelos quedan locales, con manifiesto/hashes; no se instalan dependencias ni se descarga durante el análisis. Si falta runtime, hay explicación breve y acceso a Ajustes; las tablaturas guardadas siguen disponibles.
- Rust administra rutas, proceso oculto, cancelación del árbol, publicación de archivos y escritura SQLite. El worker reutiliza los motores validados del prototipo, bloquea sockets y devuelve datos limitados/validados. Una cancelación o fallo conserva la tablatura anterior y limpia temporales.

## Alternativas consideradas

1. Incrustar el servidor del prototipo: rápido, pero añade un servidor y un estado de edición independiente del proyecto. Se descarta.
2. Reescribir los modelos en Rust/JS: amplía demasiado el alcance y exige otra validación musical. Se descarta por ahora.
3. UI React y persistencia Rust con auxiliar Python local: reutiliza los motores probados y los controles de la aplicación. Es la opción elegida para ejecutar la integración solicitada.

## Evidencia necesaria

Compatibilidad de documentos antiguos, revisiones simultáneas, corrección guardada/reapertura/reanálisis, rechazo de tiempos/digitaciones imposibles, cancelación sin pérdida, runtime ausente/modificado, rutas fuera de biblioteca, exportación efectiva, visor nativo con audio real y pruebas del proyecto. Ejecutar recorridos principal y banco contra el binario de desarrollo construido con frontend actual, sin crear variantes ni tocar `release/`.
