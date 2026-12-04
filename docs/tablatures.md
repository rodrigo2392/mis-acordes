# Tablaturas experimentales

Integración preparada el 2 de diciembre de 2026 e incluida, por autorización posterior del usuario, en la misma release Windows `release/win32-x64/Mis Acordes.exe`. La entrega incorpora el frontend integrado, afinador, actualizador y el runtime de tablaturas preparado en este equipo. Las pruebas nativas de entrega usan ese ejecutable, recursos empaquetados y bibliotecas de prueba independientes.

## Uso

1. Importa y analiza una canción para preparar su audio local.
2. Abre **Tablaturas · experimental → Detectar solos y generar**. El análisis corre por CPU y puede cancelarse desde el control de análisis habitual.
3. Para un pasaje concreto, marca A y B en **Herramientas → Repetir**, vuelve a Tablaturas y pulsa **Generar tramo A–B**. No hace falta activar el bucle.
4. Elige un tramo y pulsa sus notas para buscar el punto correspondiente. **Seguir nota** sigue una sola aparición; el desplazamiento manual lo pausa, sin mover el foco. Los desplazamientos son instantáneos y respetan reducción de movimiento.
5. Corrige altura MIDI, inicio/final y cuerda/traste. Puedes añadir/quitar notas y editar tramos. **Guardar tablatura** conserva las correcciones por canción; navegar o cerrar con cambios pendientes usa la confirmación existente.
6. Exporta TXT, MIDI o JSON. TXT/MIDI toman las correcciones guardadas; JSON conserva análisis, edición y metadatos. El MIDI de revisión no reconstruye bends ni técnicas expresivas.

**Escuchar guitarra** usa el mismo reproductor, reloj y velocidad. Su pista solo tiene audio en los tramos analizados; fuera contiene silencio. Salir de Tablaturas o invalidarse la pista anterior vuelve a la mezcla conservando posición y reproducción.

Regenerar la misma fuente conserva las correcciones guardadas, separadas del resultado automático nuevo. La tablatura tiene un contador de revisión propio y no reemplaza letra/acordes o práctica. Transponer la guía o cambiar la cejilla tampoco transpone estas notas.

Si cambia realmente la fuente o su duración, no se aplica la tablatura al audio nuevo. El documento anterior permanece en el historial y las revisiones específicas de tablatura de SQLite.

## Motor local opcional

El análisis no instala programas ni descarga modelos. Si falta el motor, **Elegir motor local** abre Ajustes; las tablaturas guardadas siguen disponibles para lectura y corrección.

Preparación explícita en este equipo:

```powershell
npm run tablature:prepare
```

La release detecta `runtime/tablature` junto a sus recursos locales. Si se necesita seleccionar la carpeta manualmente, usa `D:\mis-acordes\release\win32-x64\runtime\tablature` en **Ajustes → Tablaturas · experimental → Elegir carpeta**. En desarrollo se puede elegir `.local/runtime/tablature`.

La preparación puede necesitar red. Reutiliza el Python CPU preparado por `npm run separation:prepare`, instala dependencias fijadas y copia los cuatro modelos de inferencia del prototipo. Si el prototipo no está preparado, en Windows invoca su preparación explícita sin descargar muestras de investigación. El runtime resultante contiene su propio Python; no necesita el venv del prototipo, un PATH de desarrollo ni un servidor HTTP. No copia audios ni el checkpoint de entrenamiento.

Rust comprueba rutas internas y hashes de modelos/auxiliares antes de ejecutar. Python verifica de nuevo los modelos y bloquea sockets. El worker recibe el WAV administrado y una carpeta temporal propia: no abre SQLite ni modifica otros documentos.

## Persistencia y recuperación

- `SongDocument.tablature` separa `original` y `edits`; `tablature_revision` protege respuestas antiguas y guardados simultáneos. Documentos antiguos cargan tablatura vacía y revisión cero.
- El guardado es transaccional y `tablature_revisions` conserva versiones previas. Eliminar una canción retira esas revisiones mediante clave foránea.
- Cancelar termina el árbol Python, limpia temporales y mantiene el resultado anterior. Reiniciar recupera temporales `.work-tablature-*` del trabajo interrumpido.
- La guitarra se publica en una carpeta de generación única dentro de la canción. Un resultado antiguo o un fallo SQLite retira la carpeta nueva; conserva las anteriores.
- Tauri sirve la pista únicamente tras comprobar ubicación, identidad y correspondencia con el audio actual.

## Límites

Hasta diez minutos por canción, afinación E A D G B e y 22 trastes. Se propone una melodía y una digitación tocable; no se reconstruye de forma fiable la cuerda original. El detector puede fragmentar u omitir solos. Hay que revisar notas y duraciones, especialmente con distorsión y varias guitarras.

Se reutilizan los motores del [experimento con diez grabaciones reales](solo-prototype.md), sin reentrenarlos ni cambiar umbrales: detector ICASSP 2025, HTDemucs de seis fuentes y Basic Pitch ONNX. Los eventos polifónicos y curvas originales permanecen en metadatos. Corregir altura o tiempo retira curvas que ya no corresponden a la nota.

Pesos y audios permanecen fuera de Git y de descargas públicas. La release local incluye el runtime preparado; los archivos públicos usan una lista de recursos permitidos y excluyen estos modelos. Los permisos de distribución de pesos son independientes del código de sus herramientas.

## Verificación

`docs/verification/tablature-integration-windows.json` recoge el recorrido real: generación neuronal sobre audio de Pink Floyd, corrección/reapertura, inserción/eliminación, exportaciones, protección de borradores, A–B, audio compartido, respuesta tardía al salir, cancelación de Python y runtime ausente; sin errores JS ni conexiones externas.

El test comprueba que el JS incrustado en el binario coincide con `dist/index.html`. Para actualizar la entrega integrada se usa `npm run desktop:release`. `custom-protocol` también incrusta el frontend en builds de desarrollo: ejecutar `npm run build` antes de `cargo build -p mis-acordes --locked`.

Los tests Rust provocan un fallo real de commit SQLite tras publicar archivos y un guardado simultáneo durante una generación; solo duplican la inferencia para mantener esas dos comprobaciones rápidas. El recorrido nativo utiliza modelos verdaderos. Una regresión Python cubre finales fraccionarios con el reloj autoritativo de Rust.

La revisión independiente detectó y permitió corregir tres problemas de reloj/audio; su segunda revisión quedó aprobada. Recuentos y evidencia de regresión: `docs/verification/tablatures-development.json`.

La evidencia de la release integrada se registra en `docs/verification/integrated-release.json` y `docs/verification/tablature-release-windows.json`; la evidencia de desarrollo anterior se conserva como historial.
