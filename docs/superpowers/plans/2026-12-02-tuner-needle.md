# Movimiento y lectura de la aguja del afinador

El usuario aclara que la aguja no se mueve a ningún lado. Reproducción: con una señal válida a más de 600 cents del objetivo, la UI anterior ocultaba el indicador móvil, asignaba cero al valor accesible y dejaba una referencia central verde con la etiqueta fija «Afinada». La prueba nativa falló con `0 !== 1` indicadores visibles.

- [x] Consultar graphify y vault; inspeccionar sin cambiar su ventana; comprobar captura numérica de Mic In (Elgato Wave:XLR), sin guardar audio. No inferir la nota real de la cuerda física sin referencia independiente.
- [x] Prueba roja de señal fuera de escala; mostrar la aguja limitada al extremo, conservar el offset numérico y retirar la etiqueta fija «Afinada».
- [x] Referencia central gris y corta; aguja con punta, naranja al corregir y verde al estar dentro de tolerancia. Respetar movimiento reducido.
- [x] Variar la frecuencia de un mismo MediaStream con el objetivo fijo (108/112/165/73,4/110 Hz contra La2): izquierda, derecha, extremo derecho, extremo izquierdo y centro. Diecinueve comprobaciones nativas, 167 frontend y 17 de empaquetado aprobadas; captura revisada.
- [x] Cierre guardado por el usuario; actualizar la misma release integrada con `npm run desktop:release`.
- [x] Recorridos de la release y evidencia integrada; registrar resultado en el vault.

Resultado: SHA256 E1236794A66AD5A739CBFDACD501E9884F4263D38D72DF7FA87ADC2D2C8C4850, igual al binario de compilación. Diecinueve comprobaciones del afinador en la release, midiendo posiciones renderizadas con `getBoundingClientRect` (ambos lados, extremos y centro). Total integrado 102: 36 aplicación, once banco, dieciséis práctica, diecinueve afinador, ocho actualizaciones y doce tablaturas. 167 frontend, 82 Rust con trece omitidas por defecto y diecisiete de empaquetado. Evidencia en `docs/verification/tuner-needle-windows.json` y `integrated-release.json`.

El cambio corrige la representación y no sustituye el detector de frecuencia ni promete precisión universal ante ruido o notas simultáneas. No se grabó ni guardó audio del usuario. Se conservan selección de micrófono, notas por cuerda y las herramientas integradas.
