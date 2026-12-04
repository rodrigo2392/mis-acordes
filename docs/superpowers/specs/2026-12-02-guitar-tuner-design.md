# Afinador de guitarra por micrófono

Petición: una herramienta sencilla por cuerda que indique si subir o bajar el tono.

Decisiones de implementación: botón «Afinador» en la barra principal, disponible sin canción; diálogo nativo con seis botones desde la sexta (Mi grave) hasta la primera (Mi agudo). Afinación estándar E2 A2 D3 G3 B3 E4, referencia La4 = 440 Hz. Selección manual para que el usuario controle qué cuerda afina. Nota grande, medidor centrado y mensajes «Sube el tono», «Baja el tono», «Afinada» (±5 cents), sin depender solo del color. Fuera de ±600 cents se pide comprobar la cuerda, sin corregir octavas artificialmente.

Enfoques: captura Web Audio y detector YIN local sin dependencias nuevas frente a captura nativa Rust (más código por plataforma) o servicio externo (contrario al procesamiento local del proyecto). Se elige Web Audio. Nunca grabar, guardar ni enviar audio. Pedir micrófono solo al pulsar «Activar micrófono». Pausar la reproducción al abrir; no reanudarla automáticamente.

Captura mono sin cancelación de eco, supresión de ruido ni control automático de ganancia. Rechazar silencio/ruido, suavizar lecturas con una mediana breve y retirar datos antiguos al dejar de sonar. Cambiar cuerda limpia la lectura. Detener/cerrar, ocultar la app o desconectar el dispositivo cancela la captura y libera pistas/contexto, incluso si el permiso se resuelve tarde. Errores de permiso, dispositivo ausente y dispositivo ocupado con reintento explícito.

Mantener estilo sobrio y legible existente, foco dentro del diálogo, Escape y devolución del foco. Comprobar 1024×768 y movimiento reducido. Declarar el uso de micrófono en ambos empaquetados macOS. No modificar canciones ni análisis. En Linux permitir la captura únicamente a la vista local principal, porque WebKitGTK no presenta un diálogo de permiso propio; en Windows/macOS conservar los permisos nativos.

Entrega: respetar la instrucción explícita del usuario en el chat «Explora detección automática de tablaturas», 2-dic-2026: no actualizar la release hasta tenerlo listo. Verificar esta etapa con un binario de desarrollo integrado, sin copiarlo a `release/`. La captura de prueba usa un WAV conocido a través del dispositivo de prueba de WebView2; no sustituye una prueba acústica con la guitarra del usuario.

## Ampliación: nota por cuerda

El usuario pide afinar en diferentes tonos y escoger la nota para cada cuerda. Conservar los seis botones; la cuerda activa tiene un selector de nota absoluta con octava, las doce notas cromáticas y nombres en español (incluidos equivalentes sostenido/bemol). Objetivos de Sol♯1 a Si5, dentro del rango comprobado del detector. La nota y frecuencia se reflejan en cada cuerda y en las indicaciones, sin plegar octavas. Cambiar objetivo o restablecer estándar limpia la lectura anterior sin reiniciar el micrófono. Guardar seis notas locales y recuperarlas al abrir; preferencias inválidas o almacenamiento no disponible vuelven a estándar sin impedir afinar. Un único selector para la cuerda activa mantiene la interfaz compacta frente a seis listas simultáneas. No añadir dependencias, alterar canciones ni actualizar la release.

## Ampliación: elegir micrófono y resolver permiso embebido

El usuario informa de varias entradas y pide seleccionar una porque no se inicia ninguna. El código anterior solo pedía el predeterminado. Reproducción aislada Windows sin simular la autorización: `getUserMedia` permanece esperando permiso y no expone nombres. La selección debe listar solo entradas, conservar el ID local, usar un ID exacto al elegir, permitir actualizar y escuchar `devicechange`. Cambiar mientras escucha sustituye la captura y libera la anterior; perder un dispositivo conocido detiene sin escoger otro silenciosamente. Un ID temporalmente oculto o una fuente virtual que no figure en el inventario no prueba desconexión; también respetar `track.onended`. Permisos tardíos siguen cancelándose.

Mostrar nivel de entrada y estado «Sin señal»/«Recibiendo audio». El permiso nativo de micrófono se resuelve en Windows/Linux únicamente para la vista principal y origen local de la aplicación; el afinador solicita captura tras el botón explícito de activar. Los permisos del sistema siguen vigentes. Cámara, ventanas secundarias y orígenes remotos conservan su política previa. Los nombres pueden no exponerse hasta conceder permiso, como especifica [Media Capture and Streams](https://www.w3.org/TR/mediacapture-streams/).

La autorización posterior del usuario de actualizar **la misma release integrada**, registrada en el vault, sustituye el aplazamiento histórico de las secciones anteriores. Para esta ampliación confirmó además que guardó y cerró Mis Acordes antes de actualizar. No crear variantes ni cerrar su proceso por la fuerza.
