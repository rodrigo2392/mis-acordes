# Mis Acordes

Aplicación de escritorio de código abierto para sacar letra y acordes de una canción y practicar con ella. Importa audio o video, transcribe con Whisper y analiza la armonía en tu equipo. Sin cuentas, subida de canciones ni telemetría.

## Capturas

Capturas reales de **Mis Acordes v0.2.0 en Windows**, con ejemplos de práctica.

**Letra, acordes y transposición**

La hoja mantiene los acordes encima de las palabras, destaca el actual y permite subir o bajar todos los acordes por semitonos.

![Hoja de acordes con transposición de dos semitonos en Mis Acordes v0.2.0](https://raw.githubusercontent.com/rodrigo2392/mis-acordes/main/docs/images/hoja-de-acordes.png?v=0.2.0)

**Piano con notas para ambas manos**

El selector de instrumento muestra las teclas del acorde actual y los nombres de las notas para la mano izquierda y la derecha.

![Guía de piano mostrando Fa menor y las notas para ambas manos](https://raw.githubusercontent.com/rodrigo2392/mis-acordes/main/docs/images/guia-de-piano.png?v=0.2.0)

**Afinador de guitarra**

Selecciona el micrófono y la nota de cada cuerda; la aguja indica si debes subir o bajar la afinación.

![Afinador de guitarra con la quinta cuerda en La y selector de micrófono](https://raw.githubusercontent.com/rodrigo2392/mis-acordes/main/docs/images/afinador-de-guitarra.png?v=0.2.0)

**Mezclador local de cuatro pistas**

Controla voz, bajo, batería y otros instrumentos; requiere el separador local opcional.

![Mezclador local de voz, bajo, batería y otros instrumentos en Mis Acordes v0.2.0](https://raw.githubusercontent.com/rodrigo2392/mis-acordes/main/docs/images/mezclador-local.png?v=0.2.0)

**Banco de acordes de guitarra**

Muestra posiciones, dedos y cejillas de los acordes.

![Banco de acordes de guitarra con el diagrama de Fa menor y posiciones alternativas](https://raw.githubusercontent.com/rodrigo2392/mis-acordes/main/docs/images/banco-de-guitarra.png?v=0.2.0)

**Tablaturas · experimental**

Consulta las notas y la digitación de un solo, corrige el resultado y exporta la tablatura. La generación automática requiere el motor local opcional.

![Tablatura de guitarra con tiempos, cuerdas y trastes en Mis Acordes v0.2.0](https://raw.githubusercontent.com/rodrigo2392/mis-acordes/main/docs/images/tablaturas.png?v=0.2.0)

## Descargar

Descarga el paquete de tu equipo desde la [última versión publicada](https://github.com/rodrigo2392/mis-acordes/releases/latest):

| Sistema | Descarga |
| --- | --- |
| Windows x64 | [mis-acordes-win32-x64.zip](https://github.com/rodrigo2392/mis-acordes/releases/latest/download/mis-acordes-win32-x64.zip) |
| Linux x64 | [mis-acordes-linux-x64.tar.gz](https://github.com/rodrigo2392/mis-acordes/releases/latest/download/mis-acordes-linux-x64.tar.gz) |
| macOS Apple Silicon | [mis-acordes-darwin-arm64.tar.gz](https://github.com/rodrigo2392/mis-acordes/releases/latest/download/mis-acordes-darwin-arm64.tar.gz) |
| macOS Intel | [mis-acordes-darwin-x64.tar.gz](https://github.com/rodrigo2392/mis-acordes/releases/latest/download/mis-acordes-darwin-x64.tar.gz) |

Cada paquete incluye la aplicación, whisper.cpp para CPU y el modelo Whisper **small multilingüe**. Conserva la carpeta completa al extraerlo: el ejecutable necesita sus recursos. **FFmpeg/ffprobe, yt-dlp, Deno y Demucs no están incluidos.**

Windows cuenta con verificación nativa de la aplicación. CI incluye compilación y pruebas para Windows, Linux y macOS; la validación interactiva de Linux y macOS sigue pendiente. Los paquetes no tienen firma de código ni notarización.

## Instalar y abrir

**Instala FFmpeg antes de analizar archivos.** Se necesitan sus dos comandos, `ffmpeg` y `ffprobe`, disponibles en el `PATH` o seleccionados en **Ajustes → Herramientas y archivos**. La [página oficial de FFmpeg](https://ffmpeg.org/download.html) enlaza las distribuciones para cada sistema.

### Windows

1. Instala FFmpeg, por ejemplo desde PowerShell con `winget install --id Gyan.FFmpeg -e`. Después, vuelve a abrir Mis Acordes para que reciba el `PATH` actualizado.
2. Instala [Microsoft Visual C++ v14 Redistributable x64](https://aka.ms/vc14/vc_redist.x64.exe), necesario para Whisper.
3. Extrae el ZIP y abre **Mis Acordes.exe**.
4. Si el equipo no tiene Microsoft Edge WebView2 Runtime, instala el [runtime de Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/).

### Linux

El binario Linux se compila en Ubuntu 24.04. Requiere un sistema compatible con glibc 2.39 o posterior y WebKitGTK 4.1:

```sh
sudo apt install ffmpeg libwebkit2gtk-4.1-0 libayatana-appindicator3-1 libxdo3
tar -xzf mis-acordes-linux-x64.tar.gz
```

Abre `mis-acordes` dentro de la carpeta extraída. En otras distribuciones compatibles instala los paquetes equivalentes. Para sistemas anteriores, compila desde el código fuente. El paquete usa bibliotecas del sistema; no es un AppImage autónomo.

### macOS

Requiere macOS 12 o posterior. Instala FFmpeg con [Homebrew](https://formulae.brew.sh/formula/ffmpeg):

```sh
brew install ffmpeg
```

Extrae el archivo de tu arquitectura y abre **Mis Acordes.app**. Puedes moverla a Aplicaciones. Si no detecta FFmpeg al abrir desde Finder, selecciona `ffmpeg` y `ffprobe` en Ajustes: Homebrew suele instalarlos en `/opt/homebrew/bin` (Apple Silicon) o `/usr/local/bin` (Intel). Al ser una aplicación sin firmar, macOS puede pedir confirmación: usa clic derecho → **Abrir**, o la opción **Abrir igualmente** en Privacidad y seguridad si el sistema la ofrece.

La transcripción en Mac Intel usa hasta dos hilos de CPU para evitar un bloqueo reproducido con ocho. Ajustes muestra ese límite; las demás plataformas conservan su configuración.

### YouTube y modelos

Para importar un enlace de YouTube instala también [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) y [Deno](https://docs.deno.com/runtime/getting_started/installation/), y hazlos accesibles en el `PATH` o selecciona sus ejecutables en Ajustes. Activa las descargas en la aplicación y pega la URL de un video individual. Se conserva su título junto al audio.

El modo sin conexión está activo inicialmente. Solo la descarga solicitada de YouTube necesita red durante el uso; la transcripción y los acordes se procesan localmente y nunca suben el audio. La aplicación no descarga herramientas ni modelos automáticamente. Para preparar un equipo sin internet, transfiere antes las dependencias y el paquete completo.

En **Ajustes** puedes elegir los ejecutables locales e importar modelos desde disco. Los modelos de letra deben ser GGML de whisper.cpp (`.bin`); no se admiten `.pt` ni GGUF. El modelo small ya viene incluido en las descargas públicas.

## Primeros pasos

1. Elige un archivo o arrástralo a la ventana.
2. Pulsa **Analizar**. Puedes desactivar **Letra** para un instrumental.
3. Reproduce la canción y lee la hoja sincronizada.
4. En **Editar**, corrige lo que necesites; después elige un formato y pulsa **Exportar**.

## Qué puedes hacer

- Importar archivos locales de audio o video, o descargar un video de YouTube con su título.
- Obtener letra con tiempos mediante Whisper local y acordes mediante un detector experimental en Rust.
- Leer frases completas con los acordes encima de las palabras: un cambio de acorde no corta el renglón y un acorde sostenido no se repite al empezar otra frase. Se respetan estrofas, saltos, secciones y anclajes manuales; se ocultan repeticiones redundantes en la lectura.
- Reproducir, buscar momentos y seguir una sola aparición del acorde actual en la hoja. El desplazamiento manual pausa el seguimiento; **Seguir** lo reanuda.
- Consultar un banco local de **60 acordes de guitarra**, con posiciones alternativas, dedos y cejillas. Pasa el cursor sobre un acorde o enfócalo con el teclado para ver su diagrama.
- Elegir **Guitarra o Piano**. Piano muestra el teclado del acorde actual, las notas en español y una guía de bajo para la mano izquierda; el banco y los diagramas usan el mismo instrumento. La elección se recuerda en este equipo. No requiere reanalizar canciones.
- Corregir letra, acordes y tiempos, colocar un acorde sobre una palabra y recuperar revisiones del historial.

La barra **Transponer acordes** permite bajar (**−**) o subir (**+**) todos los acordes un semitono a la vez, de −12 a +12. **Restablecer** vuelve a cero; **Guardar práctica** conserva el ajuste por canción. La hoja, la secuencia y los diagramas cambian juntos; el audio conserva su tono original. La cejilla y la preferencia de bemoles se ajustan en **Herramientas → Tono**.

El panel **Herramientas** reúne siete tareas:

| Herramienta | Función |
| --- | --- |
| Repetir | Bucle A–B para practicar un fragmento. |
| Tono | Transponer el cifrado y usar cejilla en la hoja, los diagramas y las guías. **No cambia el tono del audio.** |
| Ritmo | Estimar o introducir BPM, marcarlo con pulsaciones, elegir compás manualmente y alinear el metrónomo con el audio. |
| Pistas | Separar y mezclar voz, bajo, batería y otros instrumentos durante la reproducción, con un runtime Demucs local opcional. |
| Revisar | Escuchar y corregir los acordes automáticos de menor confianza con un bucle temporal. |
| Secciones | Añadir marcas como Intro, Verso o Coro y saltar a ellas. |
| Exportación | PDF, ChordPro y TXT como guías de lectura; JSON con análisis y ediciones originales. |

**Guardar práctica** conserva por canción el bucle, tono, ritmo y secciones. Las exportaciones de guía aplican la transposición y, en Guitarra, la cejilla elegida. Piano omite la cejilla sin borrarla de la práctica; el JSON conserva los datos sin transponer.

Incluye **Tablaturas · experimental**, con detección local de solos, generación de notas, corrección manual persistente y exportación. Requiere un motor opcional preparado localmente; sus modelos se excluyen de los paquetes públicos. Consulta [uso, preparación y límites](docs/tablatures.md).

Incluye también el **Afinador**, con selección de micrófono, medidor de entrada, nota y octava independientes para cada cuerda, preferencias locales y restauración de la afinación estándar. No necesita abrir una canción. Consulta [uso del afinador](docs/guitar-tuner.md).

Incorpora **actualizaciones desde GitHub**: busca al abrir y cada seis horas, muestra un banner y descarga automáticamente el paquete de tu equipo con verificación SHA-256. En Ajustes puedes desactivar la descarga automática o buscar manualmente. «Sin conexión» pausa consultas y descargas. Los paquetes son portables: cuando termine, usa «Abrir carpeta», cierra Mis Acordes y extrae el paquete para actualizar. Consulta [detalles y pruebas](docs/updates.md).

## Separación opcional con Demucs

Las descargas públicas **no incluyen Demucs ni sus pesos**: las condiciones de redistribución del modelo HTDemucs no están claras. El código de Demucs y sus pesos tienen condiciones distintas; consulta [THIRD_PARTY.md](https://github.com/rodrigo2392/mis-acordes/blob/main/THIRD_PARTY.md).

Si quieres prepararlo para uso local, clona este repositorio, instala Node y [uv](https://docs.astral.sh/uv/getting-started/installation/) y ejecuta explícitamente:

```sh
npm ci
npm run separation:prepare
```

Este paso necesita red y descarga Python, Demucs, PyTorch para CPU y el modelo verificado. Después usa **Ajustes → Separar voz antes de analizar → Elegir carpeta** y selecciona `.local/runtime/separator`, o transfiere esa carpeta completa al equipo de destino. El análisis no ejecuta instaladores ni obtiene pesos de internet.

**Pistas** permite preparar las cuatro fuentes sin cambiar la transcripción ni los acordes. La opción **Separar voz antes de analizar** envía la voz a Whisper y el acompañamiento al detector. Es experimental, empieza desactivada y puede empeorar el resultado. Detalles y comparaciones en [docs/local-separation.md](docs/local-separation.md).

## Límites actuales

- Hasta 2 GiB por archivo y 60 minutos de audio; análisis por CPU.
- Detección automática de las 12 raíces en mayor/menor; puedes escribir otras etiquetas manualmente. El banco de diagramas también incluye séptimas, maj7 y m7.
- La transcripción de canto, los tiempos por palabra y los acordes pueden requerir corrección. Falta un corpus independiente anotado para medir la precisión musical; no se promete un porcentaje de acierto.
- El BPM es una estimación que puede abstenerse. El compás se elige manualmente; agrupar frases no detecta compases.

La biblioteca y las revisiones se guardan en el directorio de datos del usuario, separadas del programa. Se trabaja sobre una copia administrada del audio; los archivos originales no se modifican. Puedes eliminar una canción y su historial desde la aplicación.

## Desarrollar

Tauri 2 + Rust, con interfaz React/TypeScript. Requiere **Node 22.19 o posterior**, Rust estable, FFmpeg/ffprobe y los [requisitos nativos de Tauri](https://v2.tauri.app/start/prerequisites/). Para compilar Whisper en Linux/macOS se necesita CMake. El script actual de preparación también exige Deno instalado y obtiene yt-dlp, aunque YouTube sea opcional al usar la aplicación.

```sh
npm ci
npm run runtime:prepare -- --model small
npm run desktop
```

`runtime:prepare` es una preparación explícita con red; descarga herramientas y el modelo, comprueba hashes y guarda su inventario en `.local/runtime/manifest.json`. La aplicación no lo ejecuta. También puedes aportar herramientas y modelos desde disco.

Para comprobar el proyecto:

```sh
npm test
npm run test:packaging
cargo test -p mis-acordes-core
```

Para compilar la entrega integrada y preparar su archivo público:

```sh
npm run desktop:release
node scripts/package-public.mjs
```

La primera orden actualiza la única carpeta `release/<plataforma>-<arquitectura>/`; cierra la aplicación antes de reemplazarla. La segunda prepara el archivo público con Whisper y small, excluyendo las herramientas externas y Demucs. No se crean variantes por funcionalidad.

La verificación nativa Windows se ejecuta con `node scripts/verify-native.mjs` y `node scripts/verify-chord-bank.mjs`; `node scripts/verify-practice.mjs` comprueba las herramientas de práctica. Usan bibliotecas aisladas. `node scripts/verify-public.mjs` comprueba el archivo público extraído y una transcripción real con sus recursos. Detalles en [docs/verification.md](https://github.com/rodrigo2392/mis-acordes/blob/main/docs/verification.md).

Código: `crates/core/` contiene el análisis y la biblioteca; `src-tauri/`, la integración de escritorio; `src/`, la interfaz; `scripts/`, preparación, empaquetado y comprobaciones. Las reglas de lectura se explican en [limpieza de acordes](https://github.com/rodrigo2392/mis-acordes/blob/main/docs/chord-cleanup.md), [seguimiento](https://github.com/rodrigo2392/mis-acordes/blob/main/docs/chord-follow.md) y [diagramas al pasar el cursor](https://github.com/rodrigo2392/mis-acordes/blob/main/docs/chord-hover.md).

## Licencia

El código propio se distribuye bajo [MIT](LICENSE). Whisper y su modelo small también usan MIT. Las dependencias, herramientas, fuentes y modelos conservan sus propias licencias y avisos; consulta [THIRD_PARTY.md](THIRD_PARTY.md) antes de redistribuirlos.
