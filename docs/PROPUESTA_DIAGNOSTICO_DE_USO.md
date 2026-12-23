# Qué lugar merece cada control de LifeCycle

Fabrizio aprobó la medición el 29/11/2026. La decisión de conservar, mover u ocultar cada control queda en sus manos.

## Qué se podía saber antes del estudio

LifeCycle recuerda la última sección y varias pestañas para poder retomarlas. Hay historiales de tareas, cobros y realizaciones, además de constancias técnicas de Push. Ninguno permite contar cuántas veces se abrió cada pestaña o estuvo disponible un botón. Los clics de meses anteriores no se pueden reconstruir con fiabilidad.

## Qué se mide durante 90 días

| Pregunta | Dato mínimo | Ejemplo |
| --- | --- | --- |
| ¿Qué destinos consultás? | Aperturas intencionales y días distintos de uso por sección o pestaña. Las reaperturas automáticas se distinguen. | Entrar a Nutrición por Hoy también cuenta como visita a Nutrición. |
| ¿Qué acceso elegís para hacer algo? | Acción, lugar de entrada y cantidad de usos por día. Incluye toque, mouse y teclado. | El informe distingue abrir un pendiente desde Hoy o desde Trabajo. |
| ¿Qué oportunidad tuviste de usar un control? | Días en que estuvo visible en pantalla y habilitado. Se registra una vez al día por control y tipo de dispositivo. | Un botón dentro de un menú cerrado o un cobro sin períodos pendientes no acumulan exposición. |
| ¿Qué queda fuera de la medición? | Catálogo versionado con nombre y finalidad de cada acción, incluidos controles condicionales, más estado de cobertura. | Un botón nuevo empieza a contar desde su incorporación. Un control sin instrumentar figura como «sin medir». |

La apertura acredita que una pantalla se mostró. Una consulta pasiva, como leer un vencimiento en Hoy, puede ser útil aunque no se toque ningún botón. Un recordatorio que cumple su función con la aplicación cerrada se valora también por esa función.

## Funcionamiento y costo

- Instrumentar destinos y acciones con identificadores estables. Agrupar por día de Argentina, tipo de dispositivo y lugar de entrada. Evitar contar el clic y la navegación resultante como dos usos de la misma acción.
- Acumular contadores en cada dispositivo y sincronizar por lotes con la cuenta propietaria. Cada lote tiene identidad estable para que un reintento no sume dos veces. La QA usa datos de prueba separados. El almacenamiento del diagnóstico queda separado de los datos funcionales y de los backups del usuario.
- Guardar solamente códigos de función y totales. Excluir nombres de clientes, textos de tareas, búsquedas, importes, contenido de salud, capturas, URLs con datos y grabaciones de sesión.
- Usar la infraestructura existente, sin proveedor de analítica ni servicio nuevo. Antes de activar, medir en QA cuántas filas y escrituras genera una semana simulada. La medición termina sola al día 90. Los datos se pueden exportar, pausar o borrar.

## La conversación al terminar

Para cada control, el informe mostraría qué resuelve, días disponible, días usado, cantidad de activaciones, última semana de uso y diferencias entre PC y teléfono. Las sugerencias de simplificación requieren exposición suficiente. Si nunca hubo oportunidad de usar algo, se explica el motivo o se indica que falta evidencia.

**Bloquear LifeCycle** queda marcado como «quiero conservarlo», por pedido de Fabrizio. Respaldos y recuperación merecen revisión individual por lo que protegen. Ante dos caminos hacia una función usada, se evalúa el acceso redundante por separado. Fabrizio decide qué conservar a mano, mover a «Más» u ocultar. Cada ocultación acordada debe quedar identificada para poder revertirla desde el chat sin borrar datos ni interrumpir avisos.

### Cómo recuperar el informe

1. Leer `started_at`, `ends_at` y `paused` en `public.usage_studies` para el grupo `owner`. La ventana empieza con el alta central y el teléfono o la PC empiezan a aportar al cargar la versión publicada. La fecha se agrupa en horario argentino.
2. Ejecutar `node scripts/usage-report.mjs --sql 30 owner` para los primeros 30 días de calendario, o usar `90 owner` para la ventana completa. Ejecutar la consulta generada en Supabase LifeCycle, paginar todas las filas si corresponde y guardar el array de resultados en un JSON privado dentro de `.tmp-sb/`.
3. Ejecutar `node scripts/usage-report.mjs ARCHIVO_PRIVADO.json`. El resultado incluye catálogo, origen, dispositivo, usos, días distintos y último uso. El total combina PC y teléfono sin sumar dos días por una misma fecha. Los códigos de las plantillas se consultan en `usage-catalog.json` de la versión correspondiente en Git.
4. Presentar primero los controles disponibles durante al menos siete días distintos y con cero usos. Ese umbral sirve para ordenar la conversación. Para cada candidato, explicar su finalidad, en qué pantalla apareció y si otro acceso a esa función tuvo uso. Los formularios compartidos y los controles sin código individual tienen cobertura agrupada. Revisar los respaldos, la recuperación y las pantallas consultadas pasivamente por separado.

Los conteos provienen de aperturas, activaciones y exposición de controles habilitados dentro de la ventana visible. La restauración de la última pantalla sólo puede aportar exposición. Quedan fuera texto ingresado, valores, consultas, claves, identificadores de registros, lectura con la app cerrada y visor de recuperación offline. Algunas activaciones por teclado se agrupan por atajo. La medición distingue celulares y tabletas móviles de PC según el navegador. Los bloques locales pendientes se reintentan con la misma identidad y revisión. La base rechaza muestras fuera de la ventana y de cuentas sin alta. Los días anteriores a la activación quedan fuera del estudio.

La lectura sigue disponible después del día 90. A pedido explícito se puede pausar el alta o borrar únicamente ese estudio y sus muestras relacionadas. Las operaciones se limitan al grupo e identidad confirmados. Las pruebas QA usan su propia alta. Los datos funcionales y sus respaldos tienen almacenamiento independiente.

### Cambio de cobertura del 20/12/2026

En la versión anterior, las acciones de la campana compartían el código
`ud8bdab8c0b21`. Los botones que usaban `data-section` como destino de una
operación de tarjetas podían computar como `visit:custom`. No adjudicar esos
conteos históricos a Abrir, Listo, Ordenar o Registrar varias por separado.
Desde la actualización, la campana distingue `critical-action:open` y
`critical-action:complete`. La sección sólo identifica navegación en botones
de navegación. Se conserva el catálogo anterior para clientes pendientes.
Al comparar períodos, considerar que las acciones de cabecera ahora sólo
acumulan exposición al desplegar Acciones y el ingreso múltiple está oculto.

### Ampliación de cobertura y revisión del día 30

La segunda actualización del 20/12 separa la apertura de Perfil de las
secciones propias. Para el período anterior, contar los accesos directos
`id:profile-btn` e `id:header-profile-btn` separados de las visitas.
Los clics en las pestañas de Perfil usan `tab:*`. Recordatorios redirige
al espacio activo, por lo que su llegada se cuenta en Personal o Trabajo.
`hub-action:new` identifica Nuevo recordatorio y `id:btn-new-custom-tracker`
identifica Nueva tarjeta desde Perfil. Un clic no acredita guardado.

Se distinguen categorías de Higiene y avisos, filtros de tarjetas, vistas de
Facultad y Salud, acciones de Finanzas y mantenimiento, tareas, proyectos,
iconos, cargas, horarios y acciones de estudio. En formularios compartidos
se indica la sección de origen cuando puede identificarse. Las instancias
de la misma acción se agrupan por función. No enviar valores, textos,
archivos ni identificadores de personas, tarjetas, carpetas o proyectos.
El catálogo conserva códigos históricos para admitir lotes pendientes.

Verificar los recorridos con `node scripts/usage-smoke.cjs` y la opción
`audit` de `scripts/ui-smoke.cjs`. El segundo comprueba que los controles
reconocibles en el DOM de prueba estén identificados. Para acciones que
no sean controles nativos, declarar `data-usage-control` y su código fijo
en `scripts/usage-inventory.mjs`. Una prueba sin controles desconocidos no
cubre automáticamente estados no renderizados, gestos o acciones externas.

En el corte solicitado al cumplirse 30 días, consultar también el día
parcial adicional (`--sql 31 owner`), distinguiéndolo de los primeros 30
días de calendario. Separar datos previos y posteriores por día completo
y marcar el 20/12 como mixto. No suspender el estudio ni modificar la
visibilidad por el resultado del informe.

El 23/12 se agruparon los estados de Suscripciones en Mostrar. Se mantienen
los cinco códigos históricos. Desde ese cambio sólo la opción seleccionada
cuenta como expuesta y se registra un uso al cambiar la selección. Antes
podían estar expuestas las cinco a la vez. Interpretar el día como mixto.
En Clientes, la edición de la ficha tiene código propio desde ese cambio.
Antes compartía código con el alta. El menú de la ficha se mide por separado.

### Referencias

[Última vista del usuario](../ui-state.mjs) · [Navegación](../app.js) · [Atajos de Hoy](../modules/TodayModule.js) · [Visibilidad de módulos](../modules/CustomTrackersModule.js) · [Actividad técnica de Push](../push-management.js)
