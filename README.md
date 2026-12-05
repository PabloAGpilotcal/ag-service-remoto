# AG SERVICE REMOTO

Planillas de servicio para el soporte remoto de Sala.

App instalable (PWA) para completar por dictado las planillas de servicio de Sala:

- **Pre Orden de Reparación** (PVS-F-21 / F8.2-20)
- **Descripción de Tareas** (F8.2-08B / F8.2-08)

Genera el PDF con el formato oficial y lo comparte al coordinador de cada sucursal por WhatsApp.

## Cómo funciona
- **Dictado:** micrófono del navegador (Chrome / Android / Edge).
- **Mejorar texto:** pasa lo dictado a lenguaje técnico (un paso por renglón, términos John Deere bien escritos). Funciona sin internet y sin costo.
- **Datos:** clientes, máquinas, coordinadores e historial se guardan en el equipo (IndexedDB). Para pasarlos a otro equipo: *Ajustes → Exportar copia* / *Importar copia*.
- **Sin internet:** todo funciona salvo el dictado por voz.

## Fondos
Las imágenes de `img/` (`portada.jpg`, `fondo-*.jpg`) se pueden reemplazar por fotos propias con el mismo nombre. Después subí `CACHE_VERSION` en `service-worker.js`.

## Actualizar
Al cambiar cualquier archivo, subí `CACHE_VERSION` en `service-worker.js` para que los equipos instalados bajen la versión nueva.
