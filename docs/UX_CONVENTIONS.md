# Convenciones de UX de LifeCycle

Este documento es obligatorio para cualquier cambio de interfaz. Su objetivo es
mantener LifeCycle clara en escritorio y móvil aunque distintas personas o
asistentes modifiquen el proyecto.

## 1. Jerarquía de acciones

- Una acción frecuente y principal debe tener texto visible: `Registrar`,
  `Guardar`, `Nueva tarjeta`.
- Una acción secundaria puede usar texto o icono según el espacio disponible.
- Una acción representada solo por un icono debe tener siempre:
  - un `aria-label` específico para lectores de pantalla;
  - un `data-tooltip` breve cuando su efecto no sea evidente.
- No se agrega tooltip a un botón cuyo texto ya explica de forma completa la
  acción.
- Un tooltip complementa la interfaz, pero nunca puede ser la única forma de
  comunicar información necesaria para completar un flujo.

Ejemplo:

```html
<button
    type="button"
    aria-label="Archivar tarjeta Cepillo de dientes"
    data-tooltip="Archivar tarjeta"
>
    <i class="ph ph-archive"></i>
</button>
```

El controlador compartido también reconoce los `title` existentes y los
convierte al tooltip visual de LifeCycle. El código nuevo debe preferir
`data-tooltip` y `aria-label`.

Los controles compactos reutilizan los componentes visuales comunes:

- `icon-btn` para cierres y acciones de solo icono; `is-danger` identifica una
  acción riesgosa y `icon-btn-sm` reduce su huella únicamente en escritorio;
- `lifecycle-checkbox` para selecciones simples visibles, dentro de una etiqueta
  `lifecycle-checkbox-label` cuando incluya texto;
- `switch` con `slider` para preferencias binarias persistentes.

No se usan cruces de texto (`&times;`) ni checkboxes nativos como controles de
interfaz. Los componentes deben conservar foco visible, estado deshabilitado y
un área táctil mínima de 44 px en móvil.

La cabecera de contenido identifica el módulo activo. En escritorio con la
barra lateral expandida no repite la marca `LifeCycle`; cuando la navegación se
contrae, en tablet o en celular, muestra una identificación compacta.

Las tarjetas configurables exponen `Editar configuración` como acción
contextual, pero siempre abren el administrador y el editor central existentes.
Los estados avanzan en este orden y no cambian los valores guardados:

- `Próximo`: empieza a mostrarse como cercano;
- `Atención`: pasa a una advertencia más visible;
- `Vencido`: alcanzó o superó el plazo configurado.

Vehículo y Salud usan composición compacta sin fusionar datos distintos. El
odómetro permanece como resumen independiente, los mantenimientos conservan
sus historiales y los fluidos vuelven a una columna en móvil. Los formularios
secundarios y los historiales extensos empiezan colapsados, pero nunca se
eliminan ni se recortan sus datos o adjuntos.

Proyectos y Finanzas comparten una preferencia local para ocultar montos. La
preferencia se conserva solo en ese navegador, afecta ambas pantallas y nunca
modifica ni sincroniza los valores reales. Los pagos, reversiones y
eliminaciones muestran una confirmación propia con el movimiento que se va a
registrar o quitar.

El historial de Proyectos separa el mes en curso de los meses cerrados. El mes
abierto sigue visible, pero no participa de los promedios hasta cerrar. Los
detalles anuales de Finanzas mantienen una tabla comparativa compacta en
escritorio y usan meses desplegables con movimientos en celular.

El estado del motor de notificaciones permanece visible como resumen. El
historial técnico vive dentro de `Diagnóstico avanzado`, empieza colapsado y
se carga al abrir `Ver actividad técnica`. Los filtros de fallos siguen
disponibles, pero la interfaz no solicita confirmar manualmente “La vi”; el
backend conserva el historial y su retención sin alterar los avisos.

Finanzas contiene dos vistas principales: `Mis finanzas` conserva ingresos,
gastos y recurrentes; `Trading` administra un calendario manual de eventos y
balances. Los avisos de Trading usan intervalos editables y no reutilizan el
recordatorio semanal `Trading & Mercado`. Cada tarjeta permite editar, pausar,
eliminar con confirmación y consultar un historial técnico breve. No se
presentan cotizaciones ni datos externos como si fueran información local.

## 2. Tooltips y dispositivos

- El tooltip aparece con mouse al mantener el puntero y con teclado al enfocar
  el control.
- `Escape`, un clic, el desplazamiento o un cambio de tamaño lo cierran.
- Debe reposicionarse para no salir de la ventana.
- En pantallas táctiles no se depende del hover: las acciones riesgosas deben
  seguir teniendo confirmación y los modos especiales deben incluir
  instrucciones visibles.
- El texto recomendado tiene entre dos y cinco palabras:
  `Editar tarjeta`, `Archivar tarjeta`, `Borrar registro`.

## 3. Acciones destructivas

- Archivar es reversible y debe preferirse a borrar.
- El borrado definitivo requiere una confirmación explícita cerca de la acción.
- Nunca se usa únicamente un color para explicar el riesgo.
- Después de archivar se ofrece `Deshacer` cuando el flujo lo permita.

## 4. Modo de ordenamiento

- El ordenamiento se inicia desde un único botón `Ordenar tarjetas`; no se
  muestran flechas permanentes en cada fila.
- Mientras está activo:
  - el contenedor cambia visualmente de tono;
  - se muestran instrucciones visibles;
  - editar, archivar y registrar quedan temporalmente fuera del flujo;
  - se ofrecen solamente `Guardar orden` y `Cancelar`;
  - arrastrar está limitado a la misma sección y categoría;
  - cambiar una tarjeta de categoría se hace desde `Editar tarjeta`.
- Con mouse o táctil se mantiene presionada y se arrastra la tarjeta.
- Con teclado se enfoca el control de agarre y se usan `Flecha arriba` y
  `Flecha abajo`.
- Los cambios permanecen como borrador hasta `Guardar orden`; se sincronizan
  con la nube una sola vez.
- Salir del módulo o cambiar la categoría cancela el borrador.

## 5. Estados y mensajes

- Una acción exitosa debe confirmar qué ocurrió.
- Un error debe indicar qué falló y, si corresponde, cómo recuperarse.
- Los estados de carga, vacío y deshabilitado deben ser distinguibles.
- No se debe afirmar que una operación se guardó en la nube antes de que el
  mecanismo de persistencia haya sido invocado correctamente.

## 6. Acciones rápidas globales

- Una acción global permanente se justifica solamente si se usa con frecuencia
  y evita abandonar el contexto actual.
- Debe reutilizar el mismo modelo de datos y la misma persistencia del módulo
  original; nunca crea una fuente paralela.
- El formulario solicita solo la información imprescindible y devuelve el foco
  al control que lo abrió al cancelar o guardar.
- Debe cerrarse con `Escape`, permitir un envío claro desde teclado y mostrar
  los errores dentro del propio formulario.
- En móvil el texto puede reducirse a un icono únicamente si conserva
  `aria-label`, tooltip y tamaño táctil suficiente.

## 7. Tarjetas y registro múltiple

- El acceso «Registrar varias» queda oculto en las secciones por decisión de
  uso personal del 20/12/2026. Se conserva el modo y su historial. Si se
  restituye, debe tener un solo botón de entrada y un modo diferenciado.
- «Nueva tarjeta» abre el editor común con la sección y categoría actuales.
  Vehículo usa su editor de Mantenimiento o Documentación. Cargas, Turnos y
  Fallas mantienen los formularios propios.
- En el alta, «Última vez» es opcional y se muestra plegado. Una fecha local
  hasta hoy inicia el ciclo con un solo registro. En blanco, el historial
  empieza vacío. Editar la configuración conserva el historial. Los avisos
  hasta resolver usan su propio estado. En estudios se crea la entrada sin
  archivo. Si el mantenimiento depende de kilómetros, completar también el
  kilometraje de ese día. Los documentos admiten vencimientos futuros.
- La campana ofrece «Abrir» en cada pendiente y «Listo» sólo si admite
  registro directo. Abrir debe ofrecer el contexto correcto sin registrar.
- El encabezado agrupa Nueva tarea, Buscar y Bloquear en Acciones (···).
  Se mantienen los atajos y el regreso del foco al control visible.
- La selección no modifica datos; recién el botón final aplica una misma marca
  de tiempo a todas las tarjetas elegidas.
- Solo se pueden seleccionar tarjetas activas y visibles en la sección o
  categoría actual.
- Cambiar de módulo, abrir el perfil o cambiar la categoría cancela el modo sin
  guardar.
- La confirmación final debe indicar cuántas tarjetas se registraron.

## 8. Personalización de baja frecuencia

- Una preferencia que se configura ocasionalmente no debe ocupar espacio
  permanente en el flujo diario. Se centraliza en el perfil.
- La pantalla cotidiana puede ofrecer un enlace breve como `Personalizar`, pero
  no debe duplicar el editor completo.
- Los accesos rápidos reutilizan el flujo y la persistencia del módulo de
  origen. Nunca crean versiones paralelas de proyectos, gastos, ingresos,
  sesiones o tarjetas.
- Si el módulo de origen está oculto, su acceso rápido también se oculta sin
  borrar la preferencia.

## 9. Revisión obligatoria

Antes de entregar un cambio de interfaz:

1. Ejecutar `npm test`.
2. Comprobar que los botones de solo icono conservan un nombre accesible.
3. Probar navegación por teclado y foco visible.
4. Probar el flujo principal con mouse y en un ancho móvil.
5. Verificar que los controles dinámicos también reciben tooltips.

6. Confirmar que cancelar un modo de edición no modifica datos.

Las pruebas de contratos de interfaz en `tests/ui-contracts.test.mjs` cubren
parte de estas reglas. No reemplazan la verificación funcional en navegador.

## 10. Plantillas reutilizables

- Una plantilla reutiliza estructura, no identidad: nunca copia cliente, fecha
  de aceptación, fecha límite calculada ni estados de entrega.
- Puede copiar nombre de servicio, plazo, comisión, origen, plan y tareas; las
  tareas se crean con identificadores nuevos y siempre pendientes.
- El presupuesto es optativo porque puede variar entre clientes.
- Aplicar una plantilla solo completa el formulario. El usuario puede revisar
  y modificar todo antes de crear el proyecto.
- Administrarlas es una acción ocasional; seleccionarlas permanece junto al
  formulario donde realmente ahorran tiempo.

## 11. Movimientos financieros recurrentes

- Una regla recurrente nunca crea ingresos ni gastos silenciosamente.
- Al vencer se muestra como pendiente y abre el formulario original con datos
  precargados; el registro ocurre únicamente después de la confirmación.
- Monto, moneda, fecha, categoría y descripción siguen siendo editables en
  cada ocurrencia.
- Cada ocurrencia guarda el identificador de la regla y su fecha prevista para
  impedir duplicados.
- Una regla se puede pausar sin perder su configuración. Eliminarla no borra
  movimientos financieros que ya fueron confirmados.

## 12. Navegación adaptativa

- La navegación cambia de presentación, no de modelo: todos los dispositivos
  deben abrir los mismos módulos y conservar los mismos identificadores.
- Escritorio usa una barra lateral contraíble; tablet, un riel compacto; móvil,
  cuatro favoritos y un acceso `Más`.
- Los favoritos móviles son una preferencia sincronizada y admiten entre uno y
  cuatro módulos. Ocultar un módulo no borra esa preferencia ni sus datos.
- El menú `Más` siempre permite llegar a los módulos restantes, a la cuenta y a
  las preferencias. `Escape` y tocar el fondo lo cierran.
- En móvil ningún flujo puede depender del hover ni de desplazamiento horizontal
  para descubrir un módulo principal.

## 13. Búsqueda y comandos

- `Ctrl+K` o `Cmd+K` abre una única paleta para buscar y ejecutar acciones.
- Buscar nunca debe indexar secretos, adjuntos privados, endpoints Push ni datos
  médicos internos. Solo usa los datos funcionales ya cargados en el cliente.
- Las acciones de la paleta abren el formulario original del módulo. No duplican
  validaciones, persistencia ni modelos de datos.
- Cuando la consulta está vacía se muestran pocas acciones frecuentes; al
  escribir se priorizan coincidencias de nombre y contexto.
- Flechas, `Enter` y `Escape` deben permitir completar el flujo sin mouse.

## 14. Recordatorios configurables

- Un recordatorio configura un aviso Push puntual, semanal, por intervalo,
  mensual o anual; no representa que
  una tarea o una tarjeta haya sido completada.
- Nombre, título, mensaje, hora, días activos, categoría y estado deben poder
  modificarse sin tocar código.
- El catálogo y su programación se sincronizan juntos para que el backend use la
  misma definición visible en la interfaz.
- Eliminar un recordatorio requiere confirmación y ofrece deshacer. No puede
  eliminar tarjetas, tareas ni historiales de otros módulos.
- Los recordatorios existentes deben migrar conservando hora, días y estado.
- Personal y Trabajo comparten editor y calendario. Los del cliente mantienen
  su vínculo e historial y se muestran también en Recordatorios de Trabajo.
- Cuenta y los ajustes comunes existen una sola vez para los dos espacios.

## 15. Bloqueo manual

- Una vez configurada la clave local, el botón `Bloquear` pide confirmación con
  `Cancelar` y `Bloquear`. Cancelar o pulsar `Escape` conserva la app desbloqueada.
- Confirmar no solicita la clave; se pide para desbloquear. El alta inicial ya
  confirma la acción mediante `Habilitar y bloquear`.
- El bloqueo oculta la interfaz de esa cuenta en ese navegador. No pausa los
  avisos ni oculta el contenido de las notificaciones del sistema operativo.

## 16. Base visual y movimiento (18/10/2026)

- `visual.css` se carga después de los estilos de los módulos y reúne los tokens,
  pestañas, controles y superficies comunes. No agrega servicios ni dependencias.
- El cambio entre módulos es inmediato, sin transiciones de opacidad ni
  desplazamiento del contenedor. Las animaciones breves se reservan para acciones
  concretas; no se anima por cada sincronización, tick o rerender.
- Se respeta siempre `prefers-reduced-motion`. Perfil → Preferencias permite
  reducir más el movimiento sólo en ese navegador; no modifica datos de la cuenta.
- La confirmación visual de registros espera el resultado de la sincronización.
  Los errores o cambios de cuenta no producen una confirmación de éxito.
- Cargas representa tiempo transcurrido, nunca porcentaje de batería medido.
  Aceptación Push, recepción y publicación siguen siendo estados diferentes.
- Proyectos muestra activos antes del alta desplegable. Los accesos rápidos abren
  el formulario original. El recorrido usa estados reales, no un porcentaje de
  avance inferido del texto libre de las fases.
- Los cargadores de Saylor muestran segmentos estáticos según sus aportes reales.
  No ejecutan operaciones, consultan precios ni generan movimiento decorativo.

## 17. Monedas e informes (23/10/2026)

- Mostrar USD/ARS cambia la presentación compartida con Proyectos. El filtro de
  moneda original es independiente; el desglose conserva lo realmente cobrado.
- Cotización Actual · automática es la vista predeterminada, compartida con
  Proyectos. Convierte también los equivalentes USD antiguos sin completar cada
  cotización. La opción histórica usa sólo cotizaciones guardadas por cobro/gasto.
  Saldo de cuentas usa siempre la referencia actual, con fecha y origen visibles.
  Las vistas no modifican monedas originales, importes ni cotizaciones guardadas.
- Si falta información histórica, se indica sin inferir moneda ni cotización.
- Confirmar importe original pide moneda e importe, sin exigir cotización.
  Los equivalentes anteriores se conservan como antecedentes. Las estimaciones
  llevan ≈ y una explicación visible, también en los totales y categorías.
- Confirmar ingresos como USD empieza sin seleccionar registros y permite revisar
  cantidad, importes y total. Respeta mes/filtros y rechaza tandas obsoletas completas.
- Registrar cuentas y conversiones es opcional; no hay compra de dólares ni
  conexión bancaria. Convertir entre cuentas no duplica ingresos ni gastos.

## Suscripciones y ficha de cliente

- La vista inicial muestra todas las propias. «Suscripciones de» elige quién
  paga y «Mostrar» filtra el estado de la lista. Los totales respetan el pagador.
  Un aviso abre la suscripción correcta aunque el filtro anterior la ocultara.
- Mantener el regreso al listado y las acciones habituales visibles. Editar
  ficha y Archivar o Reactivar están en el menú de la ficha. El archivo sigue
  solicitando confirmación y conserva el historial.
- Desde 768 px el área desplazable de módulos termina antes del botón de Perfil.
  Verificar también la barra contraída y las alturas reducidas.
