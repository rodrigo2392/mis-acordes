# Prototipo local: solos y tablaturas

La integración posterior se describe en [Tablaturas experimentales](tablatures.md). Este documento conserva el experimento inicial y sus límites; la actualización de la release está aplazada.

Experimento solicitado y ejecutado el 2 de diciembre de 2026. Es una herramienta de investigación separada del ejecutable de Mis Acordes; no se ha integrado en la biblioteca ni publicado una release. Probado en Windows x64, CPU, sobre diez grabaciones reales: dos canciones de rock, dos canciones completas de MedleyDB y seis interpretaciones de GuitarSet.

## Abrir los resultados

Con el servidor activo: **http://127.0.0.1:8793/**.

Para volver a abrirlo, desde `D:\mis-acordes`:

```powershell
& .local/solo-prototype/venv/Scripts/python.exe scripts/solo-prototype/serve.py
```

No abre una consola o navegador adicional. El servidor escucha únicamente en la interfaz local. Los resultados están en `.local/solo-prototype/results/`: visor por grabación, `result.json`, `tablature.txt`, `tablature.mid`, mezcla de escucha y guitarra de los tramos procesados. Audios, pesos y entorno no están en Git.

El visor permite buscar por nota o por candidato, escuchar mezcla/guitarra, reducir velocidad, seguir una sola nota, cambiar su altura y tiempos y elegir una posición alternativa. Las seis cuerdas conservan sus etiquetas al desplazar la tablatura. Las correcciones se descargan en JSON; no sobrescriben el análisis original ni regeneran automáticamente sus TXT/MIDI. El audio separado está vacío fuera de los tramos transcritos.

## Resultado de la prueba

### Detección automática de solos

Umbral fijado antes de evaluar: 0,5; ventanas de cinco segundos y salto de 2,5 segundos. No se entrenó ni ajustó el modelo con estas canciones. Los scores no son probabilidades calibradas.

| Grabación completa | Resultado observado |
| --- | --- |
| Pink Floyd, **Comfortably Numb**, 382,3 s | Cuatro candidatos: 122,5–155; 267,5–320; 322,5–340; 360–372,5 s. El primero se aproxima a la referencia 124,8–155,1 s. El segundo solo queda fragmentado y hay partes omitidas. Generó 876 notas candidatas. |
| Queen, **Bohemian Rhapsody**, 359,5 s | Cuatro candidatos: 162,5–165; 170–182,5; 250–255; 282,5–292,5 s. Recorta los solos y propone un tramo adicional fuera de la referencia. Generó 166 notas candidatas. |
| Phoenix, **Scotch Morris**, 177,1 s | Ningún candidato. Las anotaciones de instrumento principal identifican violín y flauta; no confundió estas melodías con guitarra. |
| Liz Nelson, **Rainfall**, 284,9 s | Cuatro candidatos, pero omite la guitarra final anotada en 278,617–284,275 s. Las anotaciones de instrumento principal disponibles solo cubren el final de esta canción: el resto no se trató como negativo conocido. |

La comparación temporal orientativa con [Guitar Solo Detection, GSD](https://github.com/ashispati/GuitarSoloDetection) arroja precisión/recall/F1 de **0,944/0,798/0,865** para Pink Floyd y **0,833/0,541/0,656** para Queen. Las versiones de YouTube tienen duraciones distintas de las ediciones de álbum del corpus. No se ajustaron desfases para mejorar estos números; no constituyen un benchmark exacto de límites.

En este equipo, con otras comprobaciones simultáneas, el recorrido completo tardó 101,3 s para Pink Floyd y 84,9 s para Queen. Son mediciones locales, no una promesa de rendimiento. El número de notas generadas no mide su corrección: estas dos mezclas no tienen una referencia independiente nota por nota.

### Generación de tablaturas

Se evaluó por separado sobre seis grabaciones de micrófono de [GuitarSet](https://zenodo.org/records/3371780), usando los eventos JAMS originales por cuerda. Estos recorridos usan el tramo completo **manual de validación**, sin condicionar la medición de notas al acierto del detector. Los candidatos automáticos se conservan y se muestran igualmente.

F1 combina precisión y recall; se exige altura a ±50 cents e inicio a ±50 ms. La segunda columna de F1 añade final de nota con tolerancia del 20 % o 50 ms como mínimo.

| Interpretación | F1 altura/inicio de tablatura | F1 incluyendo duración |
| --- | ---: | ---: |
| Bossa, `00_BN1-129-Eb_solo` | 0,8243 | 0,5000 |
| Rock, `01_Rock1-90-C#_solo` | 0,8571 | 0,6740 |
| Jazz, `02_Jazz1-130-D_solo` | 0,8609 | 0,3304 |
| Bossa, acompañamiento | 0,5495 | 0,1532 |
| Rock, acompañamiento | 0,5159 | 0,4028 |
| Jazz, acompañamiento | 0,4548 | 0,1940 |

**GuitarSet formó parte del entrenamiento de Basic Pitch.** Esta prueba diagnostica nuestra conversión y sus límites; no demuestra generalización sobre datos desconocidos. La reducción a una melodía elimina deliberadamente notas de los acompañamientos; el JSON conserva la transcripción polifónica original y el informe incluye sus métricas separadas.

La cuerda propuesta coincide con la referencia en aproximadamente 23–86 % de las notas emparejadas de las tres melodías. Es una digitación tocable estimada, no una reconstrucción fiable de cómo se tocó la grabación. Las duraciones y las mezclas con efectos requieren más revisión que la altura/inicio en guitarra aislada. Los tres acompañamientos aislados son marcados como candidatos prácticamente completos: este detector no debe presentarse como una distinción general entre riff, acompañamiento y solo.

## Cómo funciona

1. **Localizar candidatos:** checkpoint `guitar-solo-segment-cls-mjn`, del [trabajo ICASSP 2025](https://github.com/Sonata165/LeadInstrumentDetection). Entrada: mezcla mono a 24 kHz, sin normalización adicional, con el padding original de 320 muestras.
2. **Aislar guitarra:** HTDemucs `htdemucs_6s`, con seis fuentes. Se procesa cada candidato; `--guitar-only` evita la separación cuando la entrada ya es guitarra aislada.
3. **Transcribir:** [Basic Pitch 0.4.0](https://github.com/spotify/basic-pitch), ONNX en CPU, umbrales de ataque 0,5 y sostenimiento 0,3, duración mínima 60 ms, rango E2–D6. Se guardan notas y curvas originales.
4. **Tablatura:** reducción explícita a una voz y programación dinámica para reducir saltos de traste/cuerda. Afinación E A D G B e y hasta 22 trastes. No cambia la altura para acomodarla al mástil. No infiere compás, articulación original ni digitación original.

El checkpoint del detector se verifica por SHA-256 y se convierte mediante `torch.load(weights_only=True)` a Safetensors. Su contenedor de configuración se mapea a un `OrderedDict` inerte. El MERT de esta configuración equivale a HuBERT estándar, con todos los pesos ajustados y carga estricta. Se contrastó la salida con el código MERT original sobre cinco segundos de una grabación real: diferencia absoluta máxima **0,0**, forma `[1,375,768]`. No se ejecuta código remoto durante la inferencia.

Los cuatro recursos del modelo se comprueban por hash al iniciar. La inferencia bloquea sockets y usa archivos locales. La preparación es el único paso que descarga recursos. FFmpeg se ejecuta sin ventana; ningún análisis escribe en la biblioteca del usuario.

## Reproducir el experimento

Requiere `uv`, FFmpeg/ffprobe en PATH y el runtime local de separación que ya usa el proyecto (`npm run separation:prepare`, Python 3.12.13, Demucs 4.1.0 y Torch 2.10.0 CPU). El entorno del prototipo hereda esos paquetes sin modificarlos y añade una capa de dependencias fijadas en `scripts/solo-prototype/requirements.txt`. Basic Pitch se instala sin sus dependencias heredadas de TensorFlow; la ruta verificada es ONNX y NumPy 2.2.6.

Preparación explícita de modelos y muestras públicas:

```powershell
& scripts/solo-prototype/bootstrap.ps1 -Data
```

Ejecutar con cualquier archivo local de hasta diez minutos:

```powershell
& .local/solo-prototype/venv/Scripts/python.exe scripts/solo-prototype/prototype.py 'D:/musica/cancion.mp3' --output .local/solo-prototype/results/mi-cancion
```

Variantes: `--detect-only` solo localiza candidatos; `--guitar-only` declara entrada aislada; `--range 120 150` fuerza un tramo manual de transcripción y mantiene visible la detección automática. Este último caso queda identificado como manual en JSON y visor.

Evaluación GuitarSet + MedleyDB:

```powershell
& .local/solo-prototype/venv/Scripts/python.exe scripts/solo-prototype/benchmark.py
```

Las dos canciones comerciales se descargaron con yt-dlp por los enlaces listados abajo, sin cookies ni servicios de transcripción. Permanecen solo en `.local/solo-prototype/data/rock/`, con sus metadatos. El comando anterior usa únicamente las muestras públicas de investigación; no descarga canciones comerciales por su cuenta.

## Verificación

Pasaron seis comprobaciones del núcleo del prototipo y ocho recorridos del visor real en Chromium sin interfaz visible: audio original, salto temporal, edición de altura, digitación válida, rechazo de tiempos inválidos, descarga de correcciones, reproducción de guitarra/velocidad/resaltado, ancho de 1024 px y resultado vacío. Sin errores JS ni peticiones externas observadas. Se comprobó además HTTP 206 para saltar realmente dentro del audio y el bloqueo efectivo de conexiones durante inferencia. Una regresión adicional comprueba que cortar una nota para reducir la melodía también corta su curva de afinación sin alterar los eventos originales; el JSON expresa la escala y separación temporal de esas muestras.

Regresión del proyecto: **116 pruebas frontend y 17 de empaquetado**, más `cargo test --workspace --locked` aprobado; sus pruebas opcionales con herramientas/canciones externas mantienen sus omisiones predeterminadas. No se reconstruyó ni sustituyó la release canónica, por lo que no se atribuyen a este prototipo nuevos recorridos del ejecutable nativo. Las salidas y pruebas del prototipo tienen su propio alcance.

Evidencia agregada sin audio ni secuencias de notas comerciales: `docs/verification/solo-prototype.json`. Captura y comprobaciones del visor: `.local/solo-prototype/viewer.png` y `viewer-verification.json`. Los resultados originales contienen hashes, parámetros, intervalos, eventos y tiempos de proceso.

## Fuentes y alcance

- Detector y anotaciones de instrumento principal: [Sonata165/LeadInstrumentDetection](https://github.com/Sonata165/LeadInstrumentDetection), [pesos del detector](https://huggingface.co/LongshenOu/guitar-solo-segment-cls-mjn).
- Notas/cuerdas: [GuitarSet, Xi et al.](https://zenodo.org/records/3371780). Se extrajeron seis miembros del ZIP mediante rangos HTTP y validación CRC; el ZIP de anotaciones se verificó con su MD5 publicado.
- Canciones con instrumentos competidores: [muestra oficial MedleyDB](https://zenodo.org/records/1438309), archivo completo verificado por MD5; uso local de investigación.
- Límites de solos comerciales: [GSD, Pati y Lerch](https://github.com/ashispati/GuitarSoloDetection), registros 3 y 48; ediciones distintas de las fuentes de audio, limitación indicada arriba.
- Audios evaluados: [Pink Floyd, Comfortably Numb](https://www.youtube.com/watch?v=4FLjT5V5Hog) y [Queen, Bohemian Rhapsody](https://www.youtube.com/watch?v=fJ9rUzIMcZQ).

Los pesos y grabaciones no se incluyen en Git, en descargas públicas ni en el ejecutable. La licencia de código de una herramienta no concede automáticamente licencia de redistribución de sus pesos. Las condiciones de esos recursos deben resolverse por separado si se decide integrar y distribuir esta función.

El experimento demuestra que se puede completar el recorrido local y obtener material revisable. Todavía requiere corrección humana: los límites automáticos, la duración de las notas, las técnicas expresivas y la transcripción de mezclas completas no están resueltos con fiabilidad suficiente para prometer una tablatura final automática.
