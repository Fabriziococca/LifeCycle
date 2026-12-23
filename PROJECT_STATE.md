# Estado actual de LifeCycle

Actualizado el 23/12/2026. Leer junto a PROJECT_PLAN.md y DECISIONS.md.

## Acceso, Suscripciones, Clientes y rendimiento del 23/12

- [Producción](https://lifecycle-gfvo.onrender.com/) en `f223557` desde las 01:10 de Argentina. [CI correcta](https://github.com/Fabriziococca/LifeCycle/actions/runs/51244207976) y [despliegue manual](https://dashboard.render.com/web/srv-dci0nflg1s2s739saqug/deploys/dep-dclkj8ss728c73f9tcqg). Revisión de health y hashes de JS y CSS confirmados. Avisos y renovaciones con ciclos exitosos a las 01:10 y sin fallos consecutivos. Muestra de 50 entradas de logs sin advertencias ni errores.
- Alta pública de Supabase desactivada. LifeCycle devuelve `registrationEnabled: false`, sin formulario de alta. La ruta anterior respondió 403 a un envío vacío. Las cuentas existentes, los datos y las versiones de Supabase no se modificaron. El servidor usa el archivo de bloqueo de npm. El navegador sigue la rama 2 y fijar su versión requiere una decisión posterior.
- Estilos de 1.033.102 a 621.767 bytes. Transferencia Brotli de 147.009 a 88.746 bytes al abrir la página pública con caché vacía en Chrome a 1440 y 390 px. Ambos arranques sin fallos. El ahorro del 39,6 % es del CSS transferido. En comparación con las mismas fuentes sin compactar, coincidieron las 12 capturas de Higiene, Suscripciones y Clientes en ambos temas y tamaños.
- Pasaron 577 pruebas de Node, incluyendo la equivalencia de 10.672 reglas de iconos, y la verificación de los paquetes. Recorridos con datos sintéticos de los filtros, gastos separados, menú de cliente, teclado, archivo y reactivación, seguimiento y navegación. Sin solapamiento de Perfil en las alturas ensayadas. Auditoría de 37 vistas en siete anchos y ambos temas. Sin sesión personal, QA autenticada en producción ni teléfono físico en estas pruebas.

## Fecha inicial y cobertura de uso del 20/12

- [Producción](https://lifecycle-gfvo.onrender.com/) en `3a766c7` desde las 04:20 de Argentina. [CI correcta](https://github.com/Fabriziococca/LifeCycle/actions/runs/50595723228) y [despliegue manual](https://dashboard.render.com/web/srv-dci0nflg1s2s739saqug/deploys/dep-dcjo3cks728c739233g0). Revisión y hashes de JS y CSS confirmados. El arranque público funcionó a 1440 y 390 px. Ambos motores completaron ciclos a las 04:21 sin fallos. Sin advertencias o errores en las 50 entradas de la muestra de logs.
- El alta permite indicar la última fecha sin crear registros intermedios. Se ampliaron los controles identificados y los destinos de navegación sin cambiar el alta del estudio. Ver [cobertura y límites](docs/PROPUESTA_DIAGNOSTICO_DE_USO.md) y [criterios de alta](docs/UX_CONVENTIONS.md).
- Pasaron 581 pruebas de Node, la verificación del paquete, las pruebas de fecha y atajos en ambos temas, y la revisión de 37 vistas en siete anchos y dos temas. Los controles detectados en esas vistas tenían código. La prueba de uso en PC y móvil emulado verificó los accesos de Perfil, la redirección de Recordatorios y la recuperación tras un fallo de sincronización. Datos sintéticos en las pruebas de interacción. No se repitieron con una sesión QA en producción ni en un teléfono físico.

## Tarjetas, campana y uso personal del 20/12

- Versión anterior [LifeCycle](https://lifecycle-gfvo.onrender.com/) con `f18f91e` desde las 03:37 de Argentina. [CI correcta](https://github.com/Fabriziococca/LifeCycle/actions/runs/50591990081) y [despliegue manual](https://dashboard.render.com/web/srv-dci0nflg1s2s739saqug/deploys/dep-dcjnf6ks728c73905790). Se verificaron la revisión de producción en `/api/health`, los hashes del JS y CSS, el inicio público en escritorio y móvil y ciclos correctos de avisos y renovaciones. Sin errores ni advertencias en la muestra de logs del arranque.
- Alta desde la categoría activa, campana con Abrir independiente de Listo, acciones secundarias agrupadas y «Registrar varias» oculto. Ver [convenciones](docs/UX_CONVENTIONS.md) y [cambio de cobertura](docs/PROPUESTA_DIAGNOSTICO_DE_USO.md). Se entregó el primer corte de uso de forma privada. Se mantiene la ventana original.
- Pasaron 580 pruebas de Node, 11 comprobaciones SQL aisladas y la verificación de los archivos generados. Se inspeccionaron 28 vistas en siete anchos y dos temas. Pruebas con nube sintética de creación, persistencia, navegación sin registrar, registro único, teclado y regresiones de ambos espacios. El navegador integrado estaba sin sesión QA en el dominio vigente. Quedan fuera la repetición de esos recorridos con QA autenticada en producción y la prueba física de Push.

## Recuperación de hosting del 17/12

- Render confirmó la suspensión por facturación del servicio original `lifecycle-ykn5`. Su URL respondió HTTP 503. Fabrizio ya abrió una consulta con Render por el cómputo de horas.
- La URL operativa es [LifeCycle](https://lifecycle-gfvo.onrender.com/), en el plan Free de Render en Virginia, con el mismo repositorio y rama `main`. El despliegue inicial `dep-dci10vm1egvs73e3v1hg` sirvió `332c4ab`, cuya diferencia con la revisión anterior `3344978` es documental. Se verificaron la pantalla de ingreso, el manifiesto, la coincidencia SHA-256 de JS y CSS y el mismo proyecto de Supabase.
- Se restauró la configuración de producción aprobada, incluida la firma VAPID anterior. Los motores de avisos y renovaciones completaron ciclos a las 13:41 y 13:46 de Argentina, con cero fallos consecutivos y timeouts. La consulta de solo lectura confirmó la presencia del documento sincronizado correspondiente a la cuenta propietaria. Fabrizio inició sesión en el dominio nuevo y registró su teléfono.
- UptimeRobot `805072313` figura Up en `/api/health` con frecuencia de cinco minutos y alertas por correo a la cuenta operativa de Fabrizio. El monitor histórico `803395170` sigue asociado a la URL anterior, suspendida al comprobarla. El conector de Render previo administra el servicio original. Para publicar en el actual, usar el panel autenticado del nuevo workspace y verificar la revisión exacta.
- La sesión, instalación de la PWA, permisos Push, preferencias locales, borrador de Cardio y copia cifrada pertenecen al origen de cada navegador o dispositivo. En la URL nueva corresponde iniciar sesión con la misma cuenta, instalar la PWA, volver a habilitar los avisos y activar la copia local si se usaba. Conservar los datos locales del origen anterior mientras haya borradores, pendientes de sincronizar o copias útiles.
- En una prueba con LifeCycle en segundo plano y pantalla bloqueada, el proveedor aceptó el aviso a las 13:57:39 y el navegador lo mostró a las 13:58:31, cuando Fabrizio reabrió LifeCycle. Después de seleccionar «Sin restricciones» para Chrome y LifeCycle en los ajustes de batería del Samsung, Fabrizio confirmó que recibió las pruebas con la app cerrada y la pantalla bloqueada. La telemetría registró dos pruebas mostradas en alrededor de dos segundos a las 14:07:51 y 14:08:07. Aplicó ambos ajustes juntos.
- El cupo compartido por los dos botones de prueba Push subió de seis a 20 solicitudes por cuenta cada diez minutos. Los recordatorios programados corren fuera de ese cupo. Se comprobó el rechazo de la solicitud 21 y la renovación del cupo en local. Publicado en `3ee53ae` con 579 pruebas aprobadas, [CI exitoso](https://github.com/Fabriziococca/LifeCycle/actions/runs/50110242134) y [Render en vivo](https://dashboard.render.com/web/srv-dci0nflg1s2s739saqug/deploys/dep-dci1fbd9fdbs73ce3jo0). Los motores de avisos y renovaciones completaron otro ciclo a las 14:11 de Argentina, con cero fallos consecutivos y timeouts.

## Instrucciones de las tarjetas de clientes del 08/12

El campo Instrucciones admite textos de más de 2.000 caracteres en la tarjeta y en el editor de frecuencia. La migración `20261208195517` conserva la validación de tipo y las reglas de programación e historial. En Chrome con datos sintéticos, el mismo texto de 2.170 caracteres se pegó, guardó y recuperó íntegro tras recargar en escritorio y móvil emulado, en ambos temas. PostgreSQL aislado comprobó la persistencia por RPC y el rechazo de valores de tipo incorrecto.

Publicado en `3344978`, Render `dep-dcc61skipgvc73cjgq50`, con 579 pruebas aprobadas y [CI exitoso](https://github.com/Fabriziococca/LifeCycle/actions/runs/48147849869). Los archivos públicos coincidieron por SHA-256 y ambos motores completaron un ciclo. Se actualizó por pedido de Fabrizio el texto de la tarjeta de ngrok de Diego. Una lectura posterior confirmó la coincidencia íntegra y la conservación del historial y la programación.

## Cardio listo para iniciar y avisos previos del 03/12

- El resumen de cada etapa muestra las tandas, el tiempo a cada velocidad y la duración completa con el calentamiento elegido. Distingue el plan original de los ajustes personales y permite restaurar únicamente la combinación de etapa y llegada seleccionada.
- Con Cardio visible y el sonido habilitado, cada fase avisa al faltar 15 segundos (un tono), 5 segundos (dos pulsos) y al pasar a la siguiente (melodía). La prueba de sonido incluye las tres señales y la de fin. El reloj recupera la fase vigente sin encadenar avisos atrasados.
- Publicado en `e351e6e`, Render `dep-dc8u8bq9lscs73ep74h0`, con 579 pruebas aprobadas y [CI exitoso](https://github.com/Fabriziococca/LifeCycle/actions/runs/47210868182). Chrome comprobó los patrones de audio con otra pista reproduciéndose, la recuperación y los ajustes por etapa y llegada. En la cuenta QA a 390 px se contrastaron las cuatro etapas, ambos traslados y la transición automática de movilidad a caminata con pantalla encendida. Se descartó el entrenamiento de QA. Los archivos públicos coincidieron por SHA-256 y ambos motores registraron éxitos. La audibilidad con música y auriculares Bluetooth sigue pendiente de prueba física.

## Rutina por día y acceso al cronómetro del 03/12

- Rutina abre el día hábil actual (lunes el fin de semana). La selección se recuerda durante ese día en la pestaña. Cada ejercicio ocupa una fila; tocarla abre el editor con Guardar, Cancelar y Eliminar. Se conservan los ejercicios anteriores, los vínculos lunes/jueves y martes/viernes y el inicio de sesiones de musculación desde la rutina.
- Cardio coloca Iniciar inmediatamente después de etapa, llegada y resumen; los ajustes y la guía siguen plegados. En el reloj se identifica la inclinación junto a la velocidad. El plan y los sonidos conservan su comportamiento.
- Chrome comprobó Rutina a 320, 390 y 1440 px en claro y oscuro, incluidos guardado, cancelación, deshacer, vínculos, borradores y recarga. Cardio pasó las pruebas vertical, horizontal y de escritorio; una pista de audio independiente siguió reproduciéndose al sonar la transición en Chrome. La mezcla física por Bluetooth y el ahorro de batería dependen del teléfono. Fabrizio eligió Chrome móvil y QA para esta publicación.
- Producción quedó en `5c5b61d` con 577 pruebas aprobadas, [CI exitoso](https://github.com/Fabriziococca/LifeCycle/actions/runs/47033762176) y Render `dep-dc8epo7lot8c73ai54cg` en vivo. El JS y CSS públicos coincidieron por SHA-256; health confirmó éxitos de ambos motores. En la vista móvil de 390 px de la cuenta QA se agregó un ejercicio de lunes, se editaron 2 series, 7 repeticiones y 12,5 kg y se recuperaron los valores el jueves tras recargar. Se retiró la prueba y se comprobó la ausencia en ambos días. Cardio inició desde el resumen y mostró tanda, fase, velocidad, inclinación y próxima fase. Se descartó esa sesión de prueba.

## Cardio en cinta del 03/12

- Gimnasio incorpora Cardio con cuatro etapas manuales y calentamiento según el traslado. El reloj en curso y los ajustes se recuperan por cuenta en el mismo dispositivo. Las sesiones guardadas comparten historial, sincronización y respaldo con musculación. Se reutiliza el esquema vigente.
- Pasaron 577 pruebas locales. El recorrido en Chrome con nube sintética cubrió 390 × 844, 844 × 390 y 1280 × 800, incluido recuperar el reloj, omitir avisos atrasados, guardar el esfuerzo y una nota, y volver a cargar el historial. La guía de uso y las pruebas pendientes en hardware están en [Cardio en cinta](docs/CARDIO_EN_CINTA.md).
- La cuenta QA verificada probó el recorrido publicado en `9d31405`: conservó 1:55 en pausa al recargar, reanudó, saltó a caminata y guardó una sesión identificada en el historial común. Se comprobó su presencia tras recargar y su ausencia tras retirar la prueba y recargar de nuevo. El control de publicación verificó los archivos públicos por SHA-256 y los dos motores en health.
- La versión final `083b1de` ajustó el texto del resumen y pasó [Validate LifeCycle](https://github.com/Fabriziococca/LifeCycle/actions/runs/47030633202) y los tres recorridos locales de Cardio. Render completó el despliegue `dep-dc8ee5a9lscs7380i5k0`. A las 00:51 de Argentina health confirmó esa revisión y éxitos de avisos y renovaciones, sin fallos consecutivos. El JavaScript y el CSS públicos coincidieron con el build local.

## Marca y diagnóstico del 29/11

Fabrizio eligió el lazo A para la aplicación y autorizó la medición privada durante 90 días. El [diagnóstico de uso](docs/PROPUESTA_DIAGNOSTICO_DE_USO.md) incluye el método para recuperar los resultados. Las imágenes originales y su comparativa permanecen en `qa-preview/marca-2026-11-29/`.

- Alta propietaria confirmada desde el 29/11/2026 a las 21:15 hasta el 27/02/2027 a las 21:15 de Argentina. El día 30 se cumple el 29/12/2026. La consulta posterior conserva los resultados. El único efecto autorizado es medir.
- En la primera publicación `3ad9e89`, QA autenticada abrió Buscar → Guía → Editar una comida. El informe recuperado desde Supabase registró una visita a Nutrición desde Buscar, cero clics directos en su pestaña y un día de exposición. «Bloquear LifeCycle» figuró con cero usos y la decisión de conservarlo. Evidencia sintética en `.tmp-sb/diagnostico-lazo/`.
- Dos navegadores aislados, PC y móvil emulado, comprobaron que los datos pendientes sobrevivieran a una recarga tras un fallo de envío. En PostgreSQL, dos dispositivos durante siete días simulados produjeron 14 inserciones, 14 actualizaciones y 14 reintentos sin efecto. Dos bases PostgreSQL 17.12 reconstruidas pasaron el ensayo de recuperación con las 42 migraciones. El costo adicional contratado es USD 0.
- La versión final `0737ad8` pasó [Validate LifeCycle](https://github.com/Fabriziococca/LifeCycle/actions/runs/46328008353) y Manual Deploy `dep-dc6c1emi0phs738fn6u0`. Pasaron 572 pruebas locales. Health confirmó el commit y éxitos de avisos y renovaciones después de publicar. Los siete archivos de marca comprobados por HTTP coincidieron byte por byte con los locales. La sesión QA recibió el manifiesto actualizado, volvió a Hoy y la base registró una visita desde navegación. Su alta de diagnóstico quedó pausada. El reemplazo del icono en un lanzador físico queda a cargo del sistema del teléfono.

## Acciones rápidas de Hoy del 19/11

- La versión publicada es `bd59b86`. La comprobación visual de QA detectó que faltaba el icono de Nutrición. La versión final usa el icono de cubiertos incluido en la app y comprueba que todos los atajos tengan un icono disponible. Validate LifeCycle y Manual Deploy pasaron. Health confirmó el commit y un ciclo exitoso de avisos y renovaciones. Render registró cero advertencias, errores de aplicación o respuestas 5xx entre las 23:21 y 23:25 de Argentina.
- En `e498d21`, «Abrir» elige cliente, pestaña y tarjeta. La revisión muestra el nombre del cliente en Hoy. Un cobro pendiente abre el mantenimiento y conserva su confirmación explícita.
- «Anotar pendiente de cliente» y «Nutrición» son opcionales en Hoy → Personalizar. El primero abre el formulario de Trabajo sobre Hoy y pide elegir cliente cuando hay varios activos. Nutrición abre su pestaña en Gimnasio.
- La cuenta QA reprodujo el fallo anterior desde Historial y verificó ambos destinos después de publicar. Se confirmó el guardado de un pendiente para el cliente elegido tras recargar, la cancelación y la persistencia de los dos atajos. Abrir los vencimientos dejó cero registros de realización y de cobro. Tras limpiar las pruebas, las huellas de clientes, seguimientos y preferencias de Hoy coincidieron con las iniciales.
- La regresión reproducible está en `scripts/today-actions-smoke.cjs`. Se probaron anchos de 360, 390 y 1440 px en claro y oscuro y pasaron 569 pruebas automáticas. En QA autenticada también se verificaron ambos accesos a 390 px con un único cliente activo. Captura final en `.tmp-sb/qa-hoy-2026-11-19/atajos-movil-qa.jpg`. Costo adicional USD 0.

## Caché y recuperación del 19/11

- La entrega de caché quedó publicada en `db7042a`. Dos publicaciones comprobaron el cambio de versión con la misma sesión QA. En tres reaperturas móviles emuladas, la mediana de transferencia de JS y CSS bajó de 505.914 a 0 bytes. El formulario de ingreso apareció en 2,34 s frente a 3,48 s. Render registró éxitos de avisos y renovaciones tras publicar.
- Se reconstruyeron dos bases PostgreSQL locales con 41 migraciones cada una. Se verificaron 453 entradas de catálogo, restauración del respaldo de la app, propiedad de datos, monedas, adjunto sintético y reversión atómica. Las tres diferencias de versión se conciliaron en Git. La recuperación se ensayó con datos sintéticos y el proyecto de Supabase se consultó en lectura.
- Métodos, límites, evidencia y pasos reproducibles en [Caché móvil y recuperación](docs/CACHE_Y_RECUPERACION_2026-11-19.md).

## Publicación anterior del 19/11

- Render sirve `bc5109cb535daf1b883e68551662a46817d2ce97`. La entrega de Tareas y dependencias fue `4c74c7c`. Ambas pasaron el workflow Validate LifeCycle y Manual Deploy. Health confirmó el commit y éxitos de avisos y renovaciones. El plan y los servicios contratados siguen siendo los mismos.
- Tareas regulares usa identificadores independientes del reloj, reconciliación por campo y revisión de nube. La migración `20261119185830_guard_task_list_writes.sql` protege los datos ante envíos obsoletos y preserva los respaldos. Las versiones anteriores deben recargarse para enviar cambios pendientes. npm audit completo y de producción devolvieron cero hallazgos.
- Nutrición permite guardar o cancelar con poca altura disponible. La guía se encuentra en Buscar y en Más del móvil. Sus siete recorridos abren funciones existentes de Personal y Trabajo.
- 568 pruebas automatizadas aprobadas. QA local con navegadores independientes de 1440 y 390 px y PostgreSQL aislado. Nutrición se probó también a 390 × 420; la guía a 360, 390 y 1440 px, en temas claro y oscuro.
- QA autenticada comprobada en el navegador integrado. La tarea de prueba pasó por alta, edición desde otra pestaña y borrado. Una comida general editada persistió tras recargar y Cancelar conservó el valor anterior. Las dos colecciones recuperaron su contenido inicial. La prueba móvil usó emulación de viewport.
- Evidencia local en `.tmp-sb/qa-2026-11-19/release.json`, capturas y salidas de pruebas en el mismo directorio. La auditoría que originó la tanda se conserva en `.tmp-sb/auditoria-integral-2026-11-19/`.

## Antecedentes del corte del 17/11
- No hay desarrollo parcial, deploy en curso ni operación de escritura pendiente en esta sesión.
- Última implementación funcional: ab2b87c1e46b564173ae2268e58721a3b7621afa, corrección de suscripciones pagadas por clientes (04/11).
- La migración sólo incorpora/actualiza Markdown; no cambia código, datos, configuración, permisos, facturación ni despliegues. El commit documental posterior se identifica con git log; su código ejecutable es el mismo que ab2b87c.
- Antes de la actualización documental el único pendiente Git era qa-preview/ (61 archivos). Se preserva sin limpiar, mover ni commitear capturas en bloque.
- No se detectó servidor local/preview propio que requiriese detenerse. Los dos procesos Node asociados a esta carpeta son kernel.js/trusted-worker.js del runtime de herramientas de esta sesión, sin puertos Listen; no matarlos manualmente.

## Git y destino
- Carpeta: C:\Users\fabro\Documents\Desarrollo freelance\4_Proyectos_personales\LifeCycle.
- Rama de trabajo: codex/full-plan-audit, upstream origin/main.
- Remoto: git@github.com:Fabriziococca/LifeCycle.git.
- Rama publicada: origin/main. Al iniciar la migración, Git local, remoto (ls-remote) y producción coincidían en ab2b87c.
- Hay un único worktree. El main LOCAL está antiguo y divergente (479fc6a; ahead 9/behind 72 al corte); no cambiarse a él ni fusionarlo por rutina. La rama snapshot de Antigravity también es histórica.
- Commit de migración documental: mensaje docs: preserve LifeCycle continuity for new chat [skip render] [skip ci]. No hacer Manual Deploy de documentación para igualar health.

## Producción comprobada el 17/11
URL: https://lifecycle-ykn5.onrender.com.
- Render Lifecycle, servicio srv-d90sh067r5hc73bfo76g, workspace confirmado tea-d4ouodi4d50c73ak3dtg, main, plan Free. Config muestra autoDeploy yes; las publicaciones funcionales se hicieron manualmente con commits [skip render].
- Último deploy: dep-dblbocijnfac73fhdpr0, live, commit exacto ab2b87c1e46b564173ae2268e58721a3b7621afa.
- /api/health leído el 17/11 a las 17:58 Argentina: status ok, commit ab2b87c; motor de avisos último éxito 17:55:34.951, renovaciones 17:55:32.708; cero fallos consecutivos y timeouts.
- Supabase: consulta sólo de metadatos confirmó vigente el guard que impide gastos de clientes; avance de seguimiento permitido a service_role y no a authenticated. Sin leer/modificar documentos personales.
- No se hizo auditoría nueva de cuotas, logs históricos ni recepción física hoy. Un health sano no acredita disponibilidad continua ni todas las notificaciones.
- Transcripciones: enabled/configured/running false, coincidente con product-features.mjs.
- Hoy: Node v24.15.0; npm run check:browser y node --check server.js correctos. No se repitió innecesariamente la suite completa para una migración sólo documental.

## Suscripciones de clientes publicadas el 04/11
Regla: las suscripciones vinculadas a clientes las pagan ellos. cost/currency son informativos; clientId impide registro manual/automático de gastos propios incluso ante una petición de versión vieja.
- Fuentes: helpers isClientSubscription/isExpenseSubscription, normalización autoRecordExpense=false para clientes, formularios y tarjetas compartidos, guard en Finanzas, worker y PostgreSQL.
- Migración aplicada: supabase/migrations/20261104045955_client_subscription_payer_boundary.sql. No es una migración de datos.
- Propias: conservan gasto manual/automático. Clientes: costo informativo. Todas: gasto propio y costo del cliente separado.
- 564 tests aprobados, SQL aislado, UI local 1440/390 y ambos temas. QA productiva autenticada con soyfabr, alta/edición/recarga, sin acciones de gasto y sin overflow; request RPC de cliente bloqueado sin escrituras.
- Fixture QA Pagador 04/11 / QA Servicio del cliente 04/11: importe ficticio USD 20; suscripción pausada y ficha archivada al cerrar. Finanzas de QA sin cambios. No reactivar ni usar este caso como dato personal.
- CI Validate LifeCycle: https://github.com/Fabriziococca/LifeCycle/actions/runs/41776627613, success. Pages también success en esa publicación.
- Recibo local canónico: .tmp-sb/release-client-payer-2026-11-04.json.
- Capturas locales: .tmp-sb/qa-client-payer-2026-11-04/pc-oscuro.png y movil-editor.png.
- Logs del release 04/11: ventana 05:01:38–05:03:32 UTC, sin warning/error; no presentarlos como una revisión de logs del 17/11.

## Entregas previas que no hay que rehacer
- Diseño claro/oscuro cereza/rosa adaptado a PC y móvil; arranque HTTP/2 resuelto con bundle y reintento de acceso.
- Personal/Trabajo; recordatorios compartidos, una sola vez y horarios con controles comunes; Suscripciones en Trabajo.
- Clientes: vínculos explícitos por cliente, mantenimientos con cobros confirmables, tarjetas de ciclos con registro directo, otra fecha desde menú, Seguimientos compacto.
- Suscripciones de Diego creadas por pedido explícito anterior: Webshare anclada 04/11/2026 17:47; ngrok 29/11/2026 21:00; ambas cada 30 días, avisos 7/5/3/2/1/0 a las 22:00, adelantados a la hora de renovación el último día. Son anclas históricas: NO volver a crearlas, resetear fechas ni presumir que esa sigue siendo su próxima renovación.
- Finanzas USD/ARS: originales/histórico/valor actual, estimados identificados, confirmación en lote de ingresos antiguos, gráfico de ingresos y conversiones opcionales sin duplicar ingresos.
- Modales de Proyectos/Finanzas y promedios de ingresos corregidos en octubre.
- Evidencia por tanda en docs/ y recibos concretos de .tmp-sb/. No inferir ausencia de una función por una fila vieja del plan A–F.

## Navegador y recursos al migrar
- Inventario 17/11: navegador integrado de este chat id 2, sin pestañas; MCP Apps id 1, sin pestañas; sin Page/documento compañero ni artefactos/worktrees adjuntos.
- No hay pestaña LifeCycle/QA/Supabase/Render que marcar o recuperar por ID. No se cerró ningún navegador/ventana ajeno.
- Al migrar el 17/11, la comprobación previa era del 04/11. El 19/11 se verificó de nuevo la identidad QA y se cerraron las pestañas abiertas para las pruebas.
- docs/ACCESS_REGISTER.md contiene rutas/roles y recuperación sin secretos. No usar almacenamiento de navegador/tokens como atajo ni suponer que una sesión es QA por estar abierta.
- La propuesta aprobada persiste en design-preview.html y qa-preview/visual-2026-10-25/. Un viejo localhost puede estar cerrado; no es una caída de producción.
- Automatización Codex Revisión de Supabase LifeCycle cada 5 días: PAUSED, id revisi-n-diaria-de-supabase-lifecycle, heartbeat ligado al chat anterior. No reanudar, duplicar ni trasladar por esta migración. Es diferente del scheduler operativo de avisos de LifeCycle, que sigue activo en Render.

## Próxima acción
Al cumplir 30 días de medición, hacer una revisión de solo lectura por días de exposición, uso y dispositivo. Hay una revisión local única programada. Separar los períodos de las actualizaciones del 20/12 y del 23/12 y tratar ambas fechas como mixtas. Consultar [los cambios de exposición de filtros y edición de clientes](docs/PROPUESTA_DIAGNOSTICO_DE_USO.md). Se mantiene la ventana de 90 días.
