# Integración de tablaturas experimentales

> **For agentic workers:** usar `superpowers:executing-plans`, ejecución continua en esta sesión; revisión de conjunto al terminar.

**Goal:** Integrar la detección local y las tablaturas corregibles en la canción, preservando datos y sin actualizar la release.
**Architecture:** UI React conectada por IPC a Rust; documentos originales/ediciones y contador propio en SQLite; worker Python opcional verificado, con proceso cancelable.
**Tech Stack:** React/TypeScript, Tauri/Rust, Python CPU, motores del prototipo existente.
**Spec:** `docs/superpowers/specs/2026-12-02-tablatures-design.md`.

## Global Constraints

- No ejecutar empaquetado ni actualizar `release/` durante esta etapa.
- Mantener procesamiento local, modelos opcionales, ninguna descarga al analizar.
- Preservar biblioteca real, letra/acordes, correcciones originales y trabajos de otras sesiones.
- Comandos PowerShell sin perfiles; subprocesos ocultos.

## Review Focus

- Respuesta antigua de bootstrap o de guardado no debe revertir tablaturas nuevas.
- Guardar correcciones durante una generación no permite que el resultado las sobrescriba.
- Cancelar o cerrar no deja archivos publicables a medias ni pierde el resultado anterior.
- Un cambio real de audio no reutiliza notas o una pista de guitarra de otra fuente.
- Runtime ausente, editado o con rutas externas falla con un mensaje accionable.

## Tarea 1: Modelo y persistencia

Archivos: `crates/core/src/tablature.rs`, `model.rs`, `store.rs`, `tests/tablature.rs`; `src/lib/types.ts`, `songMerge.ts`, `tablature.ts` y pruebas.

- [x] Pruebas rojas: documento antiguo, guardado independiente, revisión antigua, ediciones conservadas tras regeneración/reanálisis, cambio de fuente y datos inválidos.
- [x] Implementar `TabDocument`, `TabContent`, `TabNote`, `TabRegion`, `validate`, `Store::save_tablature_edits` y `Store::save_tablature_analysis`.
- [x] Probar mezcla de respuestas y validación/digitación frontend; ejecutar pruebas enfocadas verdes.

## Tarea 2: Runtime y trabajo local

Archivos: `scripts/tablature/worker.py`, `scripts/prepare-tablature.mjs`, `crates/core/src/tablature.rs`, `service.rs`, `src-tauri/src/lib.rs`, ajustes/IPC.

- [x] Pruebas rojas: runtime inválido, trabajo cancelado, publicación segura y sin pérdida, detección real local.
- [x] Preparar runtime opcional autocontenido a partir del Python local existente y dependencias fijadas. Fijar hashes de worker/modelos.
- [x] Implementar trabajo de tablatura con mismo bloqueo/cancelación, temporales en carpeta de canción, validación y publicación atómica de guitarra; comandos IPC para generar/guardar/audio/exportar.
- [x] Ejecutar pruebas enfocadas con worker y audio real; asegurar que el runtime no necesita PATH de desarrollo ni red.

## Tarea 3: Interfaz y corrección manual

Archivos: `src/components/TablaturePanel.tsx`, `tablature.css`, `SongWorkspace.tsx`, `SettingsDialog.tsx`, `App.tsx`.

- [x] Pruebas rojas de edición, inserción/eliminación y exportación efectiva.
- [x] Añadir pestaña compacta experimental, generación automática/A–B, corrección con guardado y guardia de borrador, seguimiento y escucha opcional usando el reproductor actual.
- [x] Probar teclado/foco, desplazamiento, errores y preservación de cambios ante respuestas IPC y navegación.

## Tarea 4: Verificación integrada sin release

Archivos: `scripts/verify-tablature.mjs`, documentación y evidencia.

- [x] Compilar frontend y binario de desarrollo; ejecutar suite frontend/Rust/empaquetado y pruebas Python.
- [x] Ejecutar recorridos nativos de tablatura, principal y banco contra ese binario de desarrollo con bibliotecas aisladas.
- [x] Revisar el conjunto, corregir hallazgos y guardar evidencia/notas. Comprobar que el SHA-256 del ejecutable de release sigue igual.

Evidencia final: `docs/verification/tablatures-development.json`. Release intacta; actualización aplazada por el usuario.
