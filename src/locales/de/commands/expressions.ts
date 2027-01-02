export default {
  expressions: {
    description: "TomoriBot beibringen, wann die eigenen Emojis und Sticker des Servers passen.",
    initialize: {
      description: "Alle eigenen Emojis und Sticker per KI-Bildanalyse einordnen",
      overwrite_description: "Bisherige Ausdrucksdaten löschen und neu beginnen",
      success_title: "Ausdrücke eingerichtet",
      success_description:
        "{emoji_count} Emojis und {sticker_count} Sticker analysiert und eingeordnet (insgesamt {total}).",
      model_incompatible_title: "Inkompatibles Modell",
      model_incompatible_description:
        "Dein aktuelles Modell ({model_name}) unterstützt {missing_capability} nicht. Wähle unter `/config` > Modelle > Modelle wechseln ein Modell, das BILDANALYSE und STRUKTURIERTE AUSGABE unterstützt.",
      vision_fallback_title: "Kein kompatibles Modell verfügbar",
      vision_fallback_description:
        "Weder dein Chatmodell (**{chat_model}**) noch dein Bildanalysemodell (**{vision_model}**) kann die Ausdrücke einrichten. Du brauchst ein Modell, das BILDANALYSE und STRUKTURIERTE AUSGABE unterstützt. Tausche eines der beiden Modelle unter `/config` > Modelle > Modelle wechseln aus.",
      already_initialized_title: "Nichts mehr einzurichten",
      already_initialized_description: "Alle Emojis und Sticker sind bereits analysiert und eingeordnet.",
      partial_success_title: "Teilweise erfolgreich",
      partial_success_description:
        "{successful} von {total} Ausdrücken analysiert. Bei {failed} weiteren Ausdrücken schlug die Verarbeitung mehrfach fehl, sie wurden übersprungen. Prüfe die Bot-Protokolle oder versuche es später erneut mit `/expressions initialize`.",
      no_matches_title: "Keine Treffer",
      no_matches_description:
        "Die KI hat die Ausdrücke analysiert, konnte aber keine Ergebnisse der Datenbank zuordnen. Möglicherweise gab es einen Verarbeitungsfehler.",
      progress_analyzing_batch:
        "Gruppe {batch_number} mit {batch_size} Ausdrücken wird analysiert. {processed} von {grand_total} fertig, {remaining} übrig …",
      rate_limited_description:
        "{processed} von {total} Ausdrücken wurden gespeichert, bevor der Anbieter Anfragen begrenzt hat. Versuche `/expressions initialize` später erneut.",
    },
    manage: {
      description: "Emojis, Sticker, eigene Ausdrücke und den Zugriff für Personas verwalten.",
      page_description: "Kategorie, die beim Öffnen angezeigt wird.",
      title: "Serverausdrücke",
      emojis: "Emojis",
      stickers: "Sticker",
      customs: "Eigene Ausdrücke",
      emojis_usable: "Ich kann {count} verschiedene Emojis verwenden.",
      emojis_usable_uninitialized:
        "Ich kann {count} verschiedene Emojis verwenden. Davon sind {uninitialized} noch nicht eingerichtet.",
      emojis_usable_uninitialized_one:
        "Ich kann {count} verschiedene Emojis verwenden. Eines ist noch nicht eingerichtet.",
      emojis_usable_one: "Ich kann ein Emoji verwenden.",
      emojis_usable_one_uninitialized: "Ich kann ein Emoji verwenden. Es ist noch nicht eingerichtet.",
      stickers_usable: "Ich kann {count} verschiedene Sticker verwenden.",
      stickers_usable_uninitialized:
        "Ich kann {count} verschiedene Sticker verwenden. Davon sind {uninitialized} noch nicht eingerichtet.",
      stickers_usable_uninitialized_one:
        "Ich kann {count} verschiedene Sticker verwenden. Einer ist noch nicht eingerichtet.",
      stickers_usable_one: "Ich kann einen Sticker verwenden.",
      stickers_usable_one_uninitialized: "Ich kann einen Sticker verwenden. Er ist noch nicht eingerichtet.",
      initialize_hint: "Mit `/expressions initialize` kannst du sie einordnen lassen.",
      initialize_hint_one: "Nutze zur Einordnung `/expressions initialize`.",
      custom_count:
        "Ich habe {count} eigene Ausdrücke. Wähle unten einen zum Bearbeiten aus oder füge einen neuen hinzu.",
      custom_count_one:
        "Ich habe einen eigenen Ausdruck. Wähle ihn unten zum Bearbeiten aus oder füge einen neuen hinzu.",
      custom_count_none: "Ich habe noch keine eigenen Ausdrücke. Füge im Menü unten einen hinzu.",
      select: "Ausdruck auswählen",
      select_custom: "Ausdruck auswählen oder hinzufügen",
      add: "+ Eigenen Ausdruck hinzufügen",
      empty_emojis: "Dieser Server hat noch keine Emojis.",
      empty_stickers: "Dieser Server hat noch keine Sticker.",
      unset: "Nicht festgelegt",
      count_unknown: "Nicht verfügbar",
      name_value: "Name: {value}",
      description_value: "Beschreibung: {value}",
      emotion_value: "Gefühl: {value}",
      usage_value: "Von Personas verwendet: {count} Mal",
      format_value: "Dateiformat: {value}",
      link: "Link",
      image: "Bild",
      video: "Video",
      edit: "Bearbeiten",
      clear: "Angaben löschen",
      edit_custom: "Ausdruck bearbeiten",
      delete: "Ausdruck löschen",
      confirm_delete: "Löschen bestätigen",
      cancel: "Abbrechen",
      delete_prompt:
        "Diesen eigenen Ausdruck samt Datei löschen? Wenn du ihn später erneut hinzufügst, beginnt die Nutzungszählung von vorn.",
      whitelist: "Zugriff für Personas",
      unrestricted: "Alle Personas auf diesem Server dürfen diesen Ausdruck verwenden.",
      restricted: "Zugelassene Personas: {personas}",
      restricted_empty:
        "Noch darf keine Persona diesen Ausdruck verwenden. Füge eine Persona hinzu, um ihr Zugriff zu geben.",
      add_persona: "Persona hinzufügen",
      remove_persona: "Persona entfernen",
      persona_pages: "Mit den Pfeilen siehst du weitere Personas.",
      persona_label: "Persona",
      stats_hint: "Die Nutzungszahlen sind möglicherweise veraltet.",
      open_link: "Link öffnen",
      preview_unavailable:
        "Ich kann gerade keine Vorschau zeigen. Du kannst diesen Ausdruck trotzdem bearbeiten oder löschen.",
      add_title: "Eigenen Ausdruck hinzufügen",
      edit_title: "Ausdruck bearbeiten",
      name_label: "Name",
      description_label: "Beschreibung",
      emotion_label: "Gefühl",
      link_label: "Link",
      file_label: "Datei",
      description_help: "Beschreibe, wann und wie der Bot diesen Ausdruck verwenden soll.",
      link_help: "Beliebiger Link, etwa Tenor-GIF oder Website. Ich poste ihn unverändert. Bei Upload leer lassen.",
      file_help: "PNG, JPEG, WebP, GIF oder MP4 bis 10 MB. Bei einem Link leer lassen.",
      link_replace_help:
        "Beliebiger Link, etwa Tenor-GIF oder Website. Beide Felder leer lassen, um das Medium zu behalten.",
      file_replace_help:
        "PNG, JPEG, WebP, GIF oder MP4 bis 10 MB. Beide Felder leer lassen, um das Medium zu behalten.",
      saved_title: "Ausdruck gespeichert",
      saved_detail: "Deine Änderungen sind gespeichert.",
      cleared_detail: "Beschreibung und Gefühl gelöscht. Ausdruck und Nutzungszahl bleiben erhalten.",
      deleted_detail: "Eigener Ausdruck gelöscht.",
      error_title: "Ausdruck konnte nicht gespeichert werden",
      error_stale:
        "Dieser Ausdruck wurde geändert oder entfernt. Wähle ihn erneut aus, um die aktuelle Version zu verwenden.",
      error_collision: "Ein eigener Ausdruck oder Discord-Sticker hat bereits diesen Namen. Wähle einen anderen.",
      error_invalid: "Gib einen Namen, eine Beschreibung mit höchstens 500 Zeichen und ein gültiges Gefühl an.",
      error_scope:
        "Dein Serverzugriff oder die gewählte Persona hat sich geändert. Öffne `/expressions manage` erneut.",
      error_sources:
        "Gib beim Hinzufügen genau einen Link oder eine Datei an. Beim Bearbeiten kannst du beides leer lassen, um das Medium zu behalten, oder einen Ersatz angeben.",
      error_files: "Hänge nur eine Datei an.",
      error_size: "Die Datei ist zu groß. Sie muss unter 10 MB bleiben und das Uploadlimit des Servers einhalten.",
      error_url:
        "Diesen Link kann ich nicht verwenden. Nutze einen öffentlichen HTTPS-Link ohne Nutzernamen oder Passwort.",
      error_download:
        "Das Medium ließ sich nicht herunterladen. Prüfe, ob der Link erreichbar ist, und versuch es erneut.",
      error_format:
        "Das Dateiformat wird nicht unterstützt oder passt nicht zur Dateiendung. Verwende PNG, JPEG, WebP, GIF oder MP4.",
      error_encoding:
        "Dieses Videoformat kann ich nicht abspielen. Exportiere das Video als normale MP4-Datei mit H.264.",
      error_write: "Ich konnte die Änderung nicht speichern. Alles bleibt unverändert. Versuch es erneut.",
      error_file_limit:
        "Dieser Server hat das Limit von {files} eigenen Ausdrucksdateien erreicht. Lösche eine Datei oder füge diesen Ausdruck stattdessen als Link hinzu. Ein Discord-Anhang zählt als Datei, weil ich eine Kopie davon speichere.",
      error_limits_full:
        "Dieser Server hat beide Limits für eigene Ausdrücke erreicht: {files} Dateien und {links} Links. Lösche einen Eintrag, bevor du einen weiteren hinzufügst. Emojis und Discord-Sticker zählen nicht zu diesen Limits.",
      error_link_limit:
        "Dieser Server hat das Limit von {links} Links zu eigenen Ausdrücken erreicht. Lösche einen Link, bevor du einen weiteren hinzufügst.",
      unavailable: "Ich konnte die Ausdrücke dieses Servers nicht laden. Öffne `/expressions manage` erneut.",
    },
  },
};
