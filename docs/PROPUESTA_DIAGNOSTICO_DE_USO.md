# Qué lugar merece cada control de LifeCycle

Propuesta del 29/11/2026 para revisión de Fabrizio. La medición empezaría con su activación. La decisión de conservar, mover u ocultar un control sería individual y reversible.

## Qué se puede saber hoy

LifeCycle recuerda la última sección y varias pestañas para poder retomarlas. Hay historiales de tareas, cobros y realizaciones, además de constancias técnicas de Push. Ninguno permite contar cuántas veces se abrió cada pestaña o estuvo disponible un botón. Los clics de meses anteriores no se pueden reconstruir con fiabilidad.

## Qué mediría durante 90 días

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

### Fuentes del proyecto

[Última vista del usuario](../ui-state.mjs) · [Navegación](../app.js) · [Atajos de Hoy](../modules/TodayModule.js) · [Visibilidad de módulos](../modules/CustomTrackersModule.js) · [Actividad técnica de Push](../push-management.js)
