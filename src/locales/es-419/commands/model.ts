export default {
  model: {
    providerPicker: {
      no_providers_title: `No hay proveedores guardados`,
      no_providers_description: `No hay proveedores guardados disponibles para esta capacidad. Agrega uno con \`/providers\` primero.`,
    },
    text: {
      no_models_title: `No se encontraron modelos`,
      no_models_description: `No se pudieron cargar los modelos de IA disponibles desde la base de datos.`,
      invalid_model_title: `Modelo no válido`,
      invalid_model_description: `El nombre del modelo seleccionado no es válido o no está disponible.`,
      success_title: `Modelo actualizado`,
      scope_set_persona_success: `El modelo para **{persona}** se configuró en **{model}**`,
    },
    fallback: {
      no_models_description: `No hay modelos disponibles para el proveedor seleccionado.`,
    },
  },
};
