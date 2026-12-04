# Acceso directo a transposición

**Objetivo:** subir y bajar todos los acordes desde la canción sin abrir Herramientas.
**Arquitectura:** controles en `PracticeTools.tsx` que reutilizan `update`, `settings.transpose` y el guardado existente. Estilos en `practice.css`; sin otro estado persistente ni cambios musicales.
**Diseño:** `docs/superpowers/specs/2026-12-03-transpose-shortcuts.md`, ampliación de la suite de práctica autorizada.

- [x] Ampliar `scripts/verify-practice.mjs` y observar que falta el control en la release anterior.
- [x] Añadir barra con −/+, salida accesible, límites y reinicio. Sacar el único botón de guardado del panel plegable y conservar sus errores.
- [x] Verificar selector y barra sincronizados, todas las vistas, reproducción intacta, guardado con panel cerrado y reapertura. Revisar presentación ancha y estrecha.
- [x] Ejecutar pruebas del proyecto, compilar con `npm run desktop:release` y verificar principal, banco y práctica sobre esa misma release con recursos empaquetados.
- [x] Registrar evidencia y estado en el cerebro. Sin commit, publicación ni cambios a la biblioteca real.

Riesgos revisados: estado duplicado, guardado oculto, cejilla confundida con transposición, límites y regresión de los cambios integrados. Se prueba el flujo real usando bibliotecas aisladas.

Resultado: 190 pruebas frontend, 83 Rust (13 opcionales ignoradas), 17 de empaquetado; sobre la release canónica final, 36 comprobaciones principales +11 banco +17 práctica. La sesión de Piano completó su integración y seis comprobaciones nativas sobre el mismo binario. SHA256 final `A3B1C1C98D86A549AC121720FF5FBEA0763E784E61CA271468F5554D78E3935B`. Evidencia en `docs/verification/transposition-release-windows.json`.

La primera prueba nativa falló porque no existían los accesos; la regresión compacta posterior detectó menor altura de hoja y quedó resuelta en la integración de estilos de Piano. La simulación de fallo de guardado usa únicamente la respuesta HTTP de IPC: `invoke` es inmutable en Tauri. Se comprobaron error visible, borrador conservado y reintento real exitoso. Capturas de 980 px y tamaño normal revisadas. El backend, cálculo musical y diagramas conservan también los cambios de la sesión concurrente.
