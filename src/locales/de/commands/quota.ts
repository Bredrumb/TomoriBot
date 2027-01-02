export default {
  quota: {
    description: "Setze Kontingente für die KI-Generierung zurück.",
    reset: {
      description: "Setze das Kontingent für Bilder, Texte oder Videos zurück.",
      user: {
        description: "Setze den Tagesverbrauch eines Mitglieds zurück.",
        member_description: "Das Mitglied, dessen Tageskontingent du zurücksetzen möchtest.",
        quota_type_description: "Welches Kontingent möchtest du zurücksetzen?",
        image_option: "Bilderzeugung",
        text_option: "Texterzeugung",
        video_option: "Videoerzeugung",
        success_title: "Kontingent zurückgesetzt",
        success_image_description: "Das tägliche Bildkontingent für {user} wurde zurückgesetzt.",
        success_text_description: "Das tägliche Kontingent für Textanfragen von {user} wurde zurückgesetzt.",
        success_video_description: "Das tägliche Videokontingent für {user} wurde zurückgesetzt.",
      },
      global: {
        description: "Setze das gemeinsame Kontingent des Servers zurück.",
        quota_type_description: "Welches Kontingent möchtest du zurücksetzen?",
        image_option: "Bilderzeugung",
        text_option: "Texterzeugung",
        video_option: "Videoerzeugung",
        success_title: "Kontingent zurückgesetzt",
        success_image_description: "Das serverweite Bildkontingent wurde zurückgesetzt.",
        success_text_description: "Das serverweite Kontingent für Textanfragen wurde zurückgesetzt.",
        success_video_description: "Das serverweite Videokontingent wurde zurückgesetzt.",
      },
    },
  },
};
