# Afinador de guitarra Implementation Plan

**Goal:** Afina cada cuerda usando micrófono e indicaciones simples de dirección.
**Architecture:** Detector puro TypeScript, controlador de captura local y diálogo React. Integración en la barra principal sin depender de una canción.
**Tech Stack:** React, TypeScript, Web Audio, Vitest, Tauri/WebView2, Playwright.
**Spec:** ../specs/2026-12-02-guitar-tuner-design.md

## Restricciones

Una sola release; todo local; ninguna grabación; permiso mediante acción explícita; liberar micrófono al cerrar; no corregir octavas ni alterar canciones.

## Riesgos a verificar

Silencio/ruido; armónicos fuertes; errores y permisos tardíos; cierres/reintentos con recursos activos; confusión entre los dos Mi; foco y tamaño mínimo.

## Tareas

- [x] Detector: escribir pruebas de las seis frecuencias, desafinación, armónicos, ruido/DC, octavas y caducidad; observar fallo; implementar `detectPitch`, `tuningReading`, `PitchTracker` en `src/lib/tuner.ts`; pasar Vitest.
- [x] Captura y UI: `src/lib/tunerMicrophone.ts`, `src/components/TunerDialog.tsx`, `src/tuner.css`; integrar en `src/App.tsx`. Comprobar captura real de WebView2 con audio controlado, permisos, reintentos, limpieza, teclado y pausa.
- [x] Distribución: declarar uso de micrófono en `src-tauri/Info.plist` y paquete portable macOS; validar paquete generado.
- [x] Entrega: suite frontend/Rust/empaquetado, binario de desarrollo, recorridos nativos principal, banco, práctica y afinador. No actualizar `release/` por la instrucción explícita encontrada en el chat de tablaturas. Revisar capturas; guardar evidencia y actualizar [[mis-acordes]] en el vault.

## Resultado

145 pruebas frontend (25 del afinador), 69 Rust aprobadas con diez omitidas explícitamente y 17 de empaquetado. Mismo binario de desarrollo integrado: 34 comprobaciones principales, 11 del banco, 16 de práctica y 11 del afinador. Capturas inspeccionadas. Se corrigieron y probaron un caso de rango/octava y un fallo inicial de lectura que podía dejar la UI escuchando. La concesión de permiso antigua no interrumpe una captura posterior. Sin errores JS ni peticiones externas observados.

Evidencia: `docs/verification/guitar-tuner-checks.json`. La release conserva su SHA256 anterior. Formato Rust global pendiente en los cambios activos de tablaturas; archivos propios con Prettier y `git diff --check` aprobados. No se hizo prueba acústica con guitarra física ni ejecución Linux/macOS.

## Ampliación solicitada: nota y octava por cuerda

- [x] Escribir y observar fallar las pruebas de frecuencia/dirección con objetivos personalizados, sostenidos/bemoles, octavas, límites y preferencias dañadas; implementar `tunerNote` y `parseTunerTargets`. Objetivos alternativos detectados a 44,1 y 48 kHz.
- [x] Selector único para la cuerda activa, objetivos independientes en los seis botones, restablecer estándar y almacenamiento local validado; limpiar lectura al cambiar sin reiniciar captura. Mantener accesibilidad del selector y descripción de octava.
- [x] Verificar captura nativa con la misma señal de 110 Hz contra tres objetivos distintos; configurar/reabrir DADGAD, recargar preferencias y restablecer; comprobar bemoles y diseño compacto. Recorridos principal y banco sobre la integración; repetir afinador tras el ajuste final de espaciado y ayuda del diálogo.
- [x] Guardar evidencia, actualizar notas del vault y conservar release vigente.

Resultado de la ampliación: 151 frontend (31 del afinador), catorce comprobaciones nativas del afinador, 34 de aplicación y once del banco. Capturas finales inspeccionadas a 1024×768 y 390×740, sin desbordamiento ni necesidad de desplazar para activar el micrófono. Las tres últimas comprobaciones nativas cubren cambio de objetivo con captura activa, independencia/persistencia de las seis notas y restauración. Evidencia en `docs/verification/guitar-tuner-custom-checks.json`. Release intacta.
