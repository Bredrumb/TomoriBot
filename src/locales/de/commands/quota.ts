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
        success_image_description: "Ich habe das tägliche Bildkontingent für {user} zurückgesetzt.",
        success_text_description: "Ich habe das Tageskontingent für Textanfragen von {user} zurückgesetzt.",
        success_video_description: "Ich habe das tägliche Videokontingent für {user} zurückgesetzt.",
      },
      global: {
        description: "Setze das gemeinsame Kontingent des Servers zurück.",
        quota_type_description: "Welches Kontingent möchtest du zurücksetzen?",
        image_option: "Bilderzeugung",
        text_option: "Texterzeugung",
        video_option: "Videoerzeugung",
        success_title: "Kontingent zurückgesetzt",
        success_image_description: "Ich habe das serverweite Bildkontingent zurückgesetzt.",
        success_text_description: "Ich habe das serverweite Kontingent für Textanfragen zurückgesetzt.",
        success_video_description: "Ich habe das serverweite Videokontingent zurückgesetzt.",
      },
    },
  },
};
