# Selección de micrófono del afinador

**Objetivo:** elegir una entrada exacta, ver nivel de señal y poder iniciar en Windows sin quedar esperando la interfaz de permisos del navegador embebido.

**Archivos:** controlador `src/lib/tunerMicrophone.ts`; inventario `src/lib/microphoneInputs.ts` y `src/components/useMicrophoneInputs.ts`; diálogo/CSS existentes; política nativa `src-tauri/src/microphone.rs` y su registro en `lib.rs`; recorrido `scripts/verify-tuner.mjs`.

- [x] Reproducir estado de permiso anterior sin `--use-fake-ui-for-media-stream`; leer instrucciones y vault.
- [x] Pruebas rojas/verde de ruta exacta, sustitución y liberación, dispositivo perdido, RMS y normalización de inventario. Política nativa roja/verde para vista/orígenes/tipo de permiso.
- [x] Inventario sin captura implícita, selección persistente, actualización manual y por conexión/desconexión, cancelación segura y nivel visible. No interpretar un ID nunca enumerado como desconexión.
- [x] 167 frontend, 82 Rust (13 opcionales omitidas), 17 de empaquetado; formato y diff. Dieciocho comprobaciones del afinador en desarrollo sin simular autorización; prueba de captura con dos entradas reales del equipo sin grabación.
- [x] Usuario confirmó guardar/cerrar la release; iniciar `npm run desktop:release` para actualizar la misma carpeta integrada.
- [x] Repetir afinador, principal y banco en la release con recursos empaquetados; revisar capturas; evidencia y vault. Verificar también herramientas integradas sin separar UI de otras sesiones.

**Resultado:** misma release actualizada con SHA256 C915364E9745760679034D692B7C898E13F71017F6ED7DD1BDE22C7C7EF6092F, coincidente con `target/release`. Dieciocho comprobaciones del afinador, 36 de aplicación, once del banco, dieciséis de práctica, ocho de actualizaciones y doce de tablaturas (101 en total). Captura real con Elgato Virtual Audio y USB2 Digital Audio, permiso `prompt → granted`, sin grabación; no se hizo prueba acústica de afinación con guitarra física. Se corrigió el inventario que interpretaba una fuente virtual nunca enumerada como desconectada y la carrera de arranque del recorrido CDP. Evidencia: `docs/verification/microphone-inputs-windows.json` e `integrated-release.json`.
