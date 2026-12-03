# Cardio en cinta

Desde **Personal → Gimnasio → Cardio** elegí la etapa y cómo llegaste. En **Ver plan completo** están los calentamientos, las cuatro etapas, la vuelta a la calma y los criterios de recuperación. La caminata de ida o vuelta queda fuera del reloj. La selección de etapa es manual.

Podés tocar **Iniciar entrenamiento** directamente después de elegir la etapa y la llegada. Una tanda es un tramo de trote o carrera seguido de una caminata de recuperación a 4,5 km/h. Estos son los valores iniciales.

| Etapa | Tandas | Trote o carrera | Caminata por tanda |
| --- | ---: | --- | --- |
| Prueba | 3 | 1 min a 8 km/h | 2 min |
| Readaptación | 5 | 2 min a 8 km/h | 2 min |
| Intervalos moderados | 5 | 1 min a 9 km/h | 3 min |
| HIIT controlado | 5 | 1 min a 10 km/h | 3 min |

El tiempo total del resumen incluye movilidad, calentamiento y caminata final. **Ajustar cinta e intervalos** permite cambiar tandas, duraciones, velocidades e inclinación. El dispositivo recuerda los valores de cada combinación de etapa y llegada para esa cuenta. Si el resumen indica **Con tus ajustes**, podés usar **Volver al plan de esta etapa** dentro de los ajustes para recuperar los valores originales de esa combinación. Las velocidades en pantalla son indicaciones para ajustar la cinta a mano.

Durante el entrenamiento, **Pausar** detiene el tiempo activo. **−15 s**, **+15 s** y **Saltar fase** actúan sobre la fase actual. **Finalizar** permite guardar una sesión parcial. Al guardar, **Gimnasio → Sesiones** muestra la duración, la configuración del bloque principal y, si los anotaste, el esfuerzo y las molestias. Se incluye en el respaldo habitual junto con musculación.

## Uso en el teléfono

1. Poné la música, conectá tus auriculares y abrí **Sonido y pantalla → Probar señales**. Escuchá en orden el tono de 15 segundos, los dos pulsos cortos de 5 segundos, la melodía de cambio de fase y la de fin. Ajustá el volumen de los avisos mientras suena tu música.
2. Con la cinta detenida, iniciá una sesión corta. Comprobá que se lea el reloj a la distancia a la que apoyás el teléfono y que escuches el cambio de fase mientras suena música. Probá desconectar y reconectar los auriculares o volver de una llamada. Si el audio queda suspendido, tocá **Probar señales**.
3. Mantené Cardio visible. Durante una fase activa, LifeCycle solicita mantener la pantalla encendida. El indicador muestra si el navegador concedió el bloqueo. Al pausar, cambiar de módulo u ocultar la app, lo libera. Al regresar a una sesión en marcha vuelve a solicitarlo. Conviene verificar el comportamiento también con el ahorro de batería de tu teléfono.
4. Para probar la recuperación, dejá pasar una transición con la pantalla bloqueada, volvé a abrir la app y compará la fase y el tiempo restante. Repetí después de cerrar y abrir la PWA. La app recupera el reloj de esa cuenta y dispositivo después del acceso habitual a LifeCycle. Volvé a habilitar el audio con un toque si el teléfono lo pide.

El navegador decide cómo mezcla el sonido con música, dónde lo reproduce y si lo suspende. Una alarma puntual con la pantalla bloqueada, otra app en primer plano o la PWA cerrada depende del sistema. El reloj se reconstruye desde la hora guardada y omite los avisos vencidos. Si dejás de entrenar, tocá **Pausar** para que el tiempo fuera de la cinta quede fuera del registro.

## Persistencia y pruebas

El temporizador guarda su estado al iniciar y con cada control. El reloj en marcha y las preferencias están en almacenamiento local por usuario. Una recarga recupera el reloj en el mismo navegador o PWA. Borrar los datos del sitio borra ese borrador. Después de guardar, la sesión usa la sincronización y el formato de respaldo de `gym_sessions`. El reloj funciona en el cliente y no escribe en la nube cada segundo. El módulo reutiliza los servicios y permisos existentes.

Las pruebas de `tests/cardio.test.mjs` cubren las etapas, los límites exactos de fase, suspensiones, ajustes, pausas y el respaldo mixto. Tras `npm run build:browser`, `node scripts/cardio-smoke.cjs` prueba el recorrido en Chrome con identidad y nube sintéticas, en móvil vertical, horizontal y escritorio. Usa Playwright, con el mismo override `LIFECYCLE_PLAYWRIGHT_MODULE` que las pruebas de interfaz del proyecto. La salida real por Bluetooth, la mezcla con música y la política de batería se validan físicamente.

Referencias técnicas: [Screen Wake Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API), [visibilidad de la página](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) y [activación del audio en Chrome](https://developer.chrome.com/blog/autoplay).
