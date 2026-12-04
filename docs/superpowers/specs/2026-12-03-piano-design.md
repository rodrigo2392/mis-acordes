# Piano en Mis Acordes

Primera entrega autorizada al responder «empieza» a la propuesta de selector Guitarra/Piano y teclado iluminado. Reutiliza los acordes existentes; no necesita reanalizar canciones.

- Selector global, también accesible en el banco; Guitarra por defecto y preferencia local recordada.
- Piano muestra un teclado compacto dentro del reproductor, sincronizado con el acorde actual, notas en español y ayuda de mano izquierda (bajo) / derecha (acorde). Silencios y símbolos desconocidos no inventan teclas. Conservar espacio de lectura en ventanas pequeñas.
- El banco, los diagramas de canción y la vista flotante usan el instrumento elegido. Conservar búsqueda, foco, Escape y seguimiento de la hoja.
- Admitir las cinco familias existentes (mayor, menor, 7, maj7, m7), sus alias y bajos explícitos como C/E. Mostrar notas con su escritura musical (Fm: Fa–Lab–Do).
- La cejilla solo afecta a Guitarra. Piano conserva la transposición y respeta la misma guía en TXT/PDF/ChordPro sin modificar la práctica guardada ni el JSON original.
- Mantener interfaz sobria y compacta con los estilos actuales. Sin red, dependencias nuevas, MIDI ni sonido sintetizado; inversiones automáticas quedan para otra entrega.

## Enfoque

Se elige una representación de piano calculada desde raíz/calidad, compartiendo el catálogo de 60 acordes y su normalización existente. Un catálogo separado duplicaría nombres y búsquedas; inferir teclas desde trastes confundiría posiciones de guitarra con voicings de piano.

## Entrega

Integrar con todos los cambios presentes del proyecto, ejecutar pruebas y recorridos nativos y actualizar únicamente `release/win32-x64/Mis Acordes.exe` mediante `npm run desktop:release`. Si la app está abierta, solicitar cierre sin terminar su proceso.
