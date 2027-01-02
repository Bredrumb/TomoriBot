export default {
  persona: {
    description: "Verwalte Persönlichkeitsvorlagen.",
    "image-tags": {
      modal_title: "Bild-Tags der Persona",
      tags_input_label: "Tags zum äußeren Erscheinungsbild",
      tags_input_description:
        "Tags zum Aussehen der Persona im Imageboard-Stil, durch Kommas getrennt. Zum Löschen leer lassen.",
      tags_input_placeholder: "kurze weiße Haare, rote Augen, Schuluniform",
      no_tags_title: "Keine Tags angegeben",
      no_tags_description: "Gib mindestens einen Tag zum Aussehen an.",
      too_many_tags_title: "Zu viele Tags",
      too_many_tags_description: "Du kannst pro Persona höchstens {max_tags} Bild-Tags festlegen.",
      tag_too_long_title: "Tag zu lang",
      tag_too_long_description: "Jeder Bild-Tag darf höchstens {max_length} Zeichen lang sein.",
      success_title: "Aussehen aktualisiert",
      success_description: "Tags zum Aussehen von **{persona_name}** aktualisiert:\n```\n{tag_list}\n```",
      cleared_title: "Angaben zum Aussehen gelöscht",
      cleared_description: "Die Tags zum Aussehen von **{persona_name}** wurden gelöscht.",
    },
    sprites: {
      add: {
        sprite_name_label: "Sprite-Name",
        sprite_name_description: "Name des Sprites. Ein vorhandener Sprite mit diesem Namen wird ersetzt.",
        sprite_name_placeholder: "wütend",
        image_label: "Sprite-Bild",
        image_description: "Lade eine PNG-, JPG- oder GIF-Datei hoch. Sie wird in PNG umgewandelt.",
        instructions_label: "Verwendungshinweise",
        instructions_description: "Optionale Hinweise dazu, wann dieser Sprite zum Einsatz kommen soll.",
        instructions_placeholder: "Bei Wut, Ärger oder sichtbarer Aufregung verwenden.",
        identity_label: "Als Identität speichern",
        identity_description:
          "Zeigt in Discord „Sprite (Persona)“ an, etwa für alternative Identitäten. Aus = normaler Name.",
      },
      edit: {
        image_description: "Optional. Lade eine PNG-, JPG- oder GIF-Datei hoch, um das Sprite-Bild zu ersetzen.",
        identity_status_on: "Identität",
        identity_status_off: "Normaler Sprite",
      },
      import: {
        archive_label: "Sprite-Archiv",
        archive_description: "Lade eine mit /persona sprites export erstellte .zip-Datei hoch.",
      },
    },
    attribute: {
      description: "Verwalte die Eigenschaften einer Persona.",
      add: {
        description: "Füge einer Persona eine Eigenschaft hinzu.",
      },
      remove: {
        description: "Entferne eine Eigenschaft einer Persona.",
      },
    },
    prompt: {
      description: "Verwalte Prompt-Anweisungen für Personas.",
      set: {
        description: "Lege einen Persona-Prompt fest.",
      },
      remove: {
        description: "Entferne einen Persona-Prompt.",
      },
    },
    "sample-dialogue": {
      description: "Füge eine Beispielnachricht samt Bot-Antwort hinzu, um mir zu zeigen, wie ich antworten soll.",
      add: {
        description: "Füge eine Beispielnachricht samt Bot-Antwort hinzu, um mir zu zeigen, wie ich antworten soll.",
      },
      remove: {
        description: "Entferne einen Beispieldialog aus meinem Gedächtnis.",
      },
    },
    name_conflict_title: "Persona-Name bereits vergeben",
    name_conflict_description:
      "Auf diesem Server gibt es bereits eine Persona namens **{name}**. Jeder Persona-Name darf pro Server nur einmal vorkommen.",
    name_too_long_title: "Persona-Name zu lang",
    name_too_long_description:
      "Der Vorname ist mein Anzeigename und darf höchstens {max} Zeichen lang sein. Kürze ihn und versuche es erneut.",
    export: {
      description: "Exportiere eine Persona als PNG-Karte, JSON-Datei oder ZIP-Paket mit Medien.",
      persona_description: "Zu exportierende Persona",
      permission_denied_title: "Persona-Export deaktiviert",
      permission_denied_description:
        "Auf diesem Server dürfen nur Mitglieder mit der Berechtigung „Server verwalten“ Personas exportieren. Bitte die Serverleitung, den Persona-Export unter /moderation > Mitgliederzugriff > Berechtigungen bearbeiten freizugeben.",
      public_delivery_notice: "Exportierte Personas werden öffentlich in diesem Kanal gepostet.",
      output_format_description: "Dateiformat für die exportierte Persona",
      tomoribot_option: "TomoriBot-Karte",
      json_option: "JSON-Rohdaten",
      sillytavern_option: "SillyTavern-kompatible PNG-Datei",
      bundle_option: "TomoriBot-Paket (ZIP: Sprites, Charakterreferenz, Stimme, Links zu eigenen Ausdrücken)",
      success_description_bundle:
        "Die Persona **{nickname}** wurde mit Avatar, Sprites, Charakterreferenz und Einstellungen exportiert. Enthalten sind auch zugewiesene Stimmproben samt Transkript und Links zu eigenen Ausdrücken, auf die diese Persona zugreifen darf. Hochgeladene Ausdrucksdateien bleiben auf diesem Server. Stelle die ZIP-Datei mit `/persona import` wieder her.",
      bundle_too_large_description:
        "Das optimierte Paket ist {size} MiB groß. Für diesen Export sind {limit} MiB erlaubt. Lass die Stimmprobe weg oder verkleinere die Originalbilder. Du kannst auch eine PNG-Karte exportieren und „Sprites exportieren“ separat nutzen. Es wurden keine Dateien weggelassen.",
      bundle_failed_description:
        "Das Paket konnte nicht vollständig erstellt werden, weil sich eine Datei nicht laden oder verarbeiten ließ. Es wurde kein Teilpaket exportiert. Prüfe die Bilder und die Stimmprobe der Persona und versuche es erneut.",
      success_title: "Persona exportiert",
      success_description:
        "Die aktuelle Persona **{nickname}** wurde exportiert! Teile die PNG-Datei mit anderen, damit auch sie diese Persona nutzen können.\n1. Lade die angehängte PNG-Datei herunter.\n2. Importiere die Persona mit `/persona import` und der PNG-Datei.",
      success_description_json:
        "Die aktuelle Persona **{nickname}** wurde als JSON-Datei exportiert.\n\n**Hinweis:** Mit `/persona import` kannst du die JSON-Datei wieder importieren. Sie enthält kein Avatarbild. Nutze den PNG-Export, wenn du den Avatar mitgeben möchtest.",
      json_importable_note:
        "Mit /persona import kannst du diesen JSON-Export wieder importieren. Er enthält kein Avatarbild. Nutze den PNG-Export, wenn du den Avatar mitgeben möchtest.",
      success_description_sillytavern:
        "Die Persona **{nickname}** wurde als SillyTavern-kompatible PNG-Datei exportiert. Sie enthält Avatar, Persönlichkeit, Beispieldialoge, Persona-Prompt und Lorebook. Mit „TomoriBot-Karte“ oder „JSON-Rohdaten“ behältst du die TomoriBot-Einstellungen bei. Das TomoriBot-Paket enthält zusätzlich die Medien.",
      failed_title: "Export fehlgeschlagen",
      avatar_failed_title: "Avatar-Download fehlgeschlagen",
      avatar_failed_description:
        "Der Avatar der Persona konnte nicht heruntergeladen werden. Versuche es später erneut.",
      embed_failed_title: "PNG-Verarbeitung fehlgeschlagen",
      embed_failed_description: "Die Metadaten konnten nicht in die PNG-Datei eingebettet werden. Versuche es erneut.",
      error_no_server_data: "Server nicht in der Datenbank gefunden. Führe zuerst /setup aus.",
      error_no_preset_data: "Keine Persona-Daten gefunden. Führe zuerst /setup aus.",
      error_validation_failed: "Die Struktur der Exportdaten konnte nicht geprüft werden.",
      error_export_failed: "Die Persona-Daten konnten nicht exportiert werden.",
    },
    import: {
      description: "Importiere eine Persona aus einer PNG-, JSON- oder CHARX-Datei oder einem TomoriBot-ZIP-Paket.",
      file_description: "PNG-, JSON- oder CHARX-Datei oder TomoriBot-ZIP-Paket mit Persona-Daten",
      invalid_bundle_description:
        "Diese ZIP-Datei ist kein gültiges TomoriBot-Persona-Paket, enthält ungültige Medien oder ist entpackt zu groß. Nutze eine mit /persona export erstellte ZIP-Datei. Deine Persona-Daten sind unverändert.",
      bundle_assets_failed_description:
        "Die Persona-Einstellungen wurden importiert, die enthaltenen Medien konnten aber nicht wiederhergestellt werden. Der Import ist unvollständig. Bewahre die ZIP-Datei auf und versuche es erneut. Wenn du eine Nebenpersona importiert hast, entferne sie vorher.",
      type_description: "Als Haupt- oder Nebenpersona importieren",
      triggers_description: "Optionale weitere Auslöser, durch Kommas getrennt („,“ oder „、“)",
      alter_no_triggers_description:
        "Diese Persona hätte keine eigenen Triggerwörter. Niemand könnte sie durch eine Nachricht aufrufen. Es wurde keine Persona hinzugefügt.",
      alter_no_triggers_retry:
        "Führe den Befehl erneut mit der Option `triggers` aus, um ihr ein eigenes Triggerwort zu geben. Du kannst auch zuerst das Triggerwort der anderen Persona unter `/config` > Persona > Auslöser entfernen.",
      alter_no_triggers_taken: "Bereits von anderen Personas verwendet: {triggers}",
      alter_no_triggers_taken_item: "{trigger} ({persona})",
      alter_no_triggers_title: "Keine Triggerwörter übrig",
      memories_description: "Nutzer- und Servererinnerungen dieser Persona behalten?",
      memories_choice_preserve: "Ja, Nutzer- und Servererinnerungen behalten",
      memories_choice_fork: "Nein, Nutzer- und Servererinnerungen zurücksetzen",
      type_choice_main: "Hauptpersona (ersetzt die aktuelle Persona)",
      type_choice_alter: "Nebenpersona",
      success_title: "Persona importiert",
      imported_confirmation: "**{nickname}** wurde importiert. Die Einzelheiten stehen in diesem Kanal.",
      summary_alter_header: "**{nickname}** wurde als Nebenpersona importiert.",
      summary_custom_expressions_skipped:
        "Eigene Ausdrücke übersprungen: {count}. Dafür braucht der Server freie Plätze für Ausdruckslinks. Die Links muss ich noch nutzen können.",
      summary_lorebook: "Lorebook-Einträge: {count}",
      summary_main_header: "**{nickname}** wurde als Hauptpersona importiert.",
      summary_media: "Wiederhergestellte Medien: {items}",
      summary_media_character_reference: "Charakterreferenz",
      summary_media_custom_expressions: "eigene Ausdrücke ({count})",
      summary_media_sprites: "Sprites ({count})",
      summary_media_voice: "Stimmprobe",
      summary_memories_fresh: "Erinnerungen: neu beginnen",
      summary_memories_kept: "Servererinnerungen behalten: {count}",
      summary_memories_not_carried:
        "Ich konnte die Identität der Erinnerungen in der Datei hier nicht bestätigen. Die bisherigen Erinnerungen wurden nicht übernommen.",
      summary_more_triggers: "(+{count} weitere)",
      summary_personality: "Eigenschaften: {attribute_count}, Beispieldialoge: {dialogue_count}",
      summary_skipped_triggers: "Bereits von einer anderen Persona verwendete Trigger ausgelassen: {triggers}",
      summary_triggers: "Trigger: {triggers}",
      post_missing_permission:
        "Persona importiert. Ich konnte die Bestätigung nicht öffentlich posten. Bitte einen Serveradmin, mir in diesem Kanal die Berechtigung {permission} zu geben.",
      nickname_update_success: "Serverspitzname aktualisiert.",
      nickname_update_failed:
        "🟡 Ich konnte meinen Serverspitznamen nicht ändern. Lege ihn in Discord auf den Namen der Hauptpersona fest.",
      avatar_update_success: "Serveravatar aktualisiert.",
      avatar_update_skipped_no_image:
        "🟡 Die importierte Datei enthielt kein Avatarbild. Die Hauptpersona behält ihren bisherigen Avatar.",
      avatar_update_rate_limited:
        "🟡 Discord hat das Limit für Änderungen erreicht. Der Serveravatar blieb unverändert. Ändere ihn bitte manuell.",
      avatar_update_failed:
        "🟡 Der Serveravatar konnte nicht aktualisiert werden. Vermutlich begrenzt Discord die Anzahl der Änderungen. Ändere ihn bitte manuell.",
      alter_success_title: "Nebenpersona importiert",
      alter_avatar_fallback_main:
        "🟡 Dieser Import enthielt kein Avatarbild. Die Nebenpersona verwendet daher vorerst den aktuellen Avatar der Hauptpersona **{nickname}**. Unter `/config` > Persona > Identität & Persönlichkeit kannst du ihn ändern.",
      alter_dm_not_allowed_title: "Keine Nebenpersonas in Direktnachrichten",
      alter_dm_not_allowed_description:
        "Nebenpersonas lassen sich nur auf Servern importieren. Führe diesen Befehl auf einem Server aus.",
      alter_name_conflict_title: "Persona-Name bereits vorhanden",
      alter_name_conflict_description:
        "Auf diesem Server gibt es bereits eine Persona namens **{name}**. Jede Persona braucht einen eigenen Namen.\n\nÄndere den Namen in der Importdatei oder entferne die vorhandene Persona mit `/persona remove`.",
      alter_limit_title: "Persona-Limit erreicht",
      alter_limit_description:
        "Dieser Server hat bereits {current} Personas. Erlaubt sind höchstens {max}. Entferne mit `/persona remove` eine Nebenpersona, bevor du eine neue importierst.",
      failed_title: "Import fehlgeschlagen",
      failed_description: "Die Persona konnte nicht importiert werden. Prüfe die Datei und versuche es erneut.",
      sprite_snapshot_failed_description:
        "Der Import wurde abgebrochen, weil sich die aktuellen Sprites der Persona nicht lesen ließen. Die Persona-Daten sind unverändert. Versuche es erneut.",
      sprite_cleanup_failed_description:
        "Die Persona wurde importiert, aber ihre bisherigen Sprite-Einträge konnten nicht gelöscht werden. Der Import ist unvollständig. Versuche es erneut oder wende dich an einen Admin.",
      sprite_storage_cleanup_partial_description:
        "Die Persona wurde importiert, aber {failed_count} bisherige Sprite-Bilder konnten nicht aus dem Speicher gelöscht werden.",
      invalid_file_type_title: "Ungültiger Dateityp",
      invalid_file_type_description:
        "Lade eine .png-, .json- oder .charx-Datei oder ein TomoriBot-Persona-Paket als .zip hoch.",
      file_too_large_title: "Datei zu groß",
      file_too_large_description: "Die Datei ist zu groß. Erlaubt sind höchstens {max_size} MB.",
      download_failed_title: "Download fehlgeschlagen",
      download_failed_description: "Die angehängte Datei konnte nicht heruntergeladen werden. Versuche es erneut.",
      invalid_charx_title: "Ungültiges Charakterkartenarchiv",
      invalid_charx_description:
        "Diese .charx-Datei ließ sich nicht als Archiv im Format Character Card V3 lesen. Lade die Karte erneut von der ursprünglichen Website herunter oder exportiere sie als .png.",
      card_conversion_failed_title: "Konvertierung der erkannten Karte gescheitert",
      card_conversion_failed_description:
        "Eine Karte aus **{source}** wurde dekodiert. Die Umwandlung ins Tomori-Format ist fehlgeschlagen. Die dekodierten Daten sind zur Prüfung angehängt. Melde das bitte über `/support discord` und füge die angehängte Datei bei.",
      charx_not_card_description:
        "Das .charx-Archiv ließ sich öffnen, aber die enthaltene Karte ist keine Charakterkarte. Prüfe, ob du die Charakterkarte selbst ausgewählt hast und nicht ein anderes Archiv aus demselben Download.",
      charx_too_large_description:
        "Die Karte in diesem Archiv ist zu groß für den Import. Erlaubt sind höchstens {max_size} MB.",
      charx_assets_too_large_description:
        "Diese Karte enthält mehr Medien, als beim Import geprüft werden können. Versuche es mit einer Karte ohne Bilder, Audio und Videos.",
      charx_assets_ignored_description:
        "🟡 Aus dieser Karte wurde nur der Persona-Text importiert. Bilder, Töne und andere Medien wurden ausgelassen. Mit `/server avatar` legst du einen Avatar fest. Sprites fügst du unter `/config` > Persona > Sprites hinzu.",
      invalid_png_title: "Ungültige PNG-Datei",
      invalid_png_description: "Die hochgeladene Datei ist kein gültiges PNG-Bild.",
      no_metadata_title: "Keine Persona-Daten gefunden",
      no_metadata_description:
        "Diese Datei enthält keine unterstützten Persona-Daten. Nutze eine mit `/persona export` erstellte Datei oder eine unterstützte SillyTavern-Charakterkarte.",
      invalid_file_title: "Ungültige Persona-Datei",
      invalid_file_description: "Das Format der Persona-Datei ist ungültig oder inkompatibel.",
      no_permission_title: "Zugriff verweigert",
      no_permission_description: "Zum Importieren von Personas brauchst du die Berechtigung **Server verwalten**.",
      error_download_timeout: "Zeitüberschreitung beim Herunterladen der Datei. Versuche es erneut.",
      error_invalid_attribute: "Ungültiger Inhalt einer Eigenschaft: {details}",
      error_attribute_flags_mismatch: "Zu jeder Eigenschaft muss eine Angabe zur Sichtbarkeit vorliegen.",
      error_invalid_dialogue_in: "Ungültiger Beispieldialog (Eingabe): {details}",
      error_invalid_dialogue_out: "Ungültiger Beispieldialog (Ausgabe): {details}",
      error_invalid_trigger_word: "Ungültiges Triggerwort: {details}",
      error_dialogue_mismatch: "Die Listen der Beispielnachrichten und -antworten sind unterschiedlich lang.",
      error_invalid_config: "Ungültige Einstellungsfelder in den Persona-Daten",
      error_no_server_data: "Server nicht in der Datenbank gefunden. Führe zuerst `/setup` aus.",
      error_name_conflict:
        "Auf diesem Server gibt es bereits eine Persona namens **{name}**. Wähle einen anderen Namen.",
      error_nickname_too_long:
        "Der Name dieser Persona überschreitet das Limit von {max} Zeichen für Serverspitznamen. Kürze ihn in der Datei und importiere sie erneut.",
      error_nsfw_persona:
        "Diese Persona ist als NSFW markiert. Du kannst sie daher nicht mit `/persona import` laden. Nutze `/nsfw persona import`.",
      error_import_failed: "Die Persona-Daten konnten nicht importiert werden.",
      error_not_json: "Die importierte Datei muss gültige JSON-Daten enthalten.",
      error_incompatible_version: "Inkompatible Vorlagenversion. Erwartet: {expected}, erhalten: {actual}",
      error_invalid_format: "Ungültiges Format der Persona-Datei",
      error_invalid_type: "Ungültiger Persona-Typ: {type}. Erwartet wird „preset“.",
      avatar_update_skipped_dm:
        "Persona importiert. Avatar und Spitzname lassen sich in Direktnachrichten nicht aktualisieren.",
      refresh_reminder: "Führe `/refresh` aus, um die Änderungen an der Persona in diesem Chat zu übernehmen.",
    },
    remove: {
      description: "Entferne eine Nebenpersona vom Server.",
      no_permission_title: "Zugriff verweigert",
      no_permission_description: "Zum Entfernen von Nebenpersonas brauchst du die Berechtigung **Server verwalten**.",
      persona_description: "Zu entfernende Nebenpersona",
      no_alters_error_title: "Keine Nebenpersonas",
      no_alters_error_description: "Keine Nebenpersonas vorhanden. Importiere welche mit `/persona import type:alter`.",
      success_title: "Nebenpersona entfernt",
      success_description: "Nebenpersona **{nickname}** entfernt.",
    },
    default: {
      description: "Wende eine Persönlichkeitsvorlage an.",
      type_description: "Auf die Hauptpersona anwenden oder als Nebenpersona anlegen",
      type_choice_default: "Hauptpersona (ersetzt die aktuelle Persona)",
      type_choice_alter: "Nebenpersona",
      triggers_description: 'Optionale weitere Trigger, durch Kommas getrennt ("," oder "、")',
      triggers_invalid:
        "Die Option `triggers` enthält zu viele oder zu lange Triggerwörter. Kürze die Liste und versuche es erneut.",
      no_permission_title: "Zugriff verweigert",
      no_permission_description: "Für Persönlichkeitsvorlagen brauchst du die Berechtigung **Server verwalten**.",
      modal_title: "Persönlichkeitsvorlage anwenden",
      select_label: "Persönlichkeitsvorlage",
      select_description: "Wähle eine Vorlage aus. Sie überschreibt die aktuellen Eigenschaften und Dialoge.",
      select_placeholder: "Vorlage auswählen …",
      no_presets_title: "Keine Vorlagen verfügbar",
      no_presets_description:
        "Für deine Sprache gibt es keine Persönlichkeitsvorlagen. Melde das bitte über `/support discord`.",
      preset_not_found: "Die ausgewählte Vorlage wurde nicht gefunden.",
      success_title: "Vorlage angewendet",
      success_details_description:
        "Vorlage **{preset_name}** auf die Persona **{nickname}** angewendet!\nEigenschaften: {attribute_count}\nBeispieldialoge: {dialogue_count}\nTriggerwörter ({trigger_word_count}): {triggers}",
      success_confirmation: "Vorlage auf **{nickname}** angewendet. Die Einzelheiten findest du in diesem Kanal.",
      avatar_update_failed:
        "🟡️ Persona übernommen. Der Serveravatar konnte wegen eines Fehlers der Discord-API nicht aktualisiert werden.",
      avatar_update_skipped_dm: "Vorlage angewendet. Avatare lassen sich in Direktnachrichten nicht aktualisieren.",
    },
    import_now: {
      button: "Jetzt importieren",
      imported: "Importiert",
      already_imported_title: "Bereits importiert",
      already_imported_description: "Diese Persona wurde bereits importiert oder der Import läuft noch.",
      no_triggers_retry:
        "Lade die angehängte PNG-Datei herunter und importiere sie mit `/persona import type:alter`. Gib mit der Option `triggers` ein eigenes Triggerwort an. Du kannst auch das Triggerwort der anderen Persona unter `/config` > Persona > Auslöser entfernen und dann erneut auf „Jetzt importieren“ klicken.",
    },
    generate: {
      description: "Erstelle eine Persönlichkeit mit KI (kompatibler Anbieter erforderlich).",
      modal: {
        title: "Persönlichkeit mit KI erstellen",
        character_name_label: "Charaktername",
        character_name_description:
          "Namen mit „,“ oder „、“ trennen. Alle sind Auslöser, der erste ist Anzeigename (max. 32 Zeichen).",
        character_name_placeholder: "z. B. Mirri, Miri, ミリ",
        character_info_label: "Charakterinfos und Sprachbeispiele",
        character_info_description: "Beschreibe den Charakter und seine Sprechweise.",
        character_info_placeholder: "Persönlichkeit, Vorgeschichte, Sprachstil, Beispielsätze usw.",
        web_search_label: "Im Web suchen?",
        web_search_description: "Infos zum Charakter suchen (für bekannte Figuren aus Medien)",
        web_search_placeholder: "Ja oder Nein auswählen",
        web_search_yes: "Ja, Informationen zum Charakter suchen",
        web_search_no: "Nein, eigenen Charakter erstellen",
        additional_inst_label: "Weitere Anweisungen",
        additional_inst_placeholder: "Optional: Weitere Anweisungen, z. B. „Der Charakter soll sich kurz fassen.“",
        file_upload_label: "Charakterbild oder -karte (optional)",
        file_upload_description:
          "Bild, Tomori-Vorlage oder SillyTavern-PNG-Karte zum Erstellen oder Ändern eines Charakters hochladen",
      },
      field_character_name: "Charaktername",
      field_character_info: "Charakterinfos und Sprachbeispiele",
      field_web_search: "Im Web suchen?",
      field_additional_inst: "Weitere Anweisungen",
      wrong_provider_title: "Inkompatibler Anbieter",
      wrong_provider_description:
        "Zum Erstellen von Vorlagen brauchst du einen kompatiblen Anbieter. Derzeit nutzt du **{current_provider}**. Wechsle unter `/config` > Modelle > Modelle wechseln zu einem unterstützten Anbieter.",
      model_incompatible_title: "Inkompatibles Modell",
      model_incompatible_description:
        "Dein aktuelles Modell (**{model_name}**) unterstützt keine **strukturierte Ausgabe**. Diese ist zum Erstellen von Personas erforderlich.\n\n**Nächste Schritte:**\nWechsle unter `/config` > Modelle > Modelle wechseln zu einem Modell mit strukturierter Ausgabe (z. B. mit der Kennzeichnung „STRUCT“).",
      image_vision_required_title: "Bilderkennung erforderlich",
      image_vision_required_description:
        "Du hast ein Bild hochgeladen, aber dein aktuelles Modell (**{model_name}**) unterstützt keine **Bilderkennung**. Es ist auch kein separates Bildanalysemodell eingerichtet.\n\n**Deine Möglichkeiten:**\n1. Richte unter `/config` > Modelle > Modelle wechseln ein separates Bildanalysemodell ein.\n2. Wechsle unter `/config` > Modelle > Modelle wechseln zu einem Modell mit Bilderkennung.\n3. Entferne das Bild und starte die Generierung erneut.",
      web_search_tools_required_title: "Websuche nicht verfügbar",
      web_search_tools_required_description:
        "Du hast die Websuche ausgewählt, aber das aktuelle Modell (**{model_name}**) unterstützt keine **Tools**.\n\n**Deine Möglichkeiten:**\n1. Wechsle unter `/config` > Modelle > Modelle wechseln zu einem Modell mit Toolunterstützung.\n2. Starte die Generierung erneut und wähle bei der Websuche „Nein“.",
      web_search_failed_title: "Persona-Erstellung abgebrochen",
      web_search_failed_description:
        "Die Persona-Erstellung wurde abgebrochen, weil die gewünschte Websuche fehlgeschlagen ist.\n\n**Das kannst du tun**\nVersuche es gleich noch einmal oder wähle bei `Im Web suchen?` die Option `Nein`, um deine Beschreibung als Grundlage zu verwenden. Schlägt die Suche weiterhin fehl, bitte die Serverleitung, die Websuche unter `/config` und den Anbieterzugriff unter `/providers` zu prüfen.",
      vision_credentials_unavailable_title: "Zugang zum Bildanalysemodell fehlt",
      vision_credentials_unavailable_description:
        "Dein Bildanalysemodell (**{vision_model_name}**) läuft bei **{vision_provider}**. Mit dem gespeicherten API-Schlüssel ließ sich das Bild nicht beschreiben. Richte die Zugangsdaten des Anbieters unter `/providers` neu ein oder prüfe `/config` > Modelle.",
      invalid_image_title: "Ungültiges Bild",
      invalid_image_description: "Lade eine gültige Bilddatei hoch (PNG, JPG, JPEG usw.).",
      error_file_too_large: "Das Avatarbild darf höchstens {max_size} MB groß sein.",
      error_download_timeout: "Zeitüberschreitung beim Avatar-Download. Versuche es erneut.",
      error_download_failed: "Das Avatarbild konnte nicht heruntergeladen werden.",
      processing_title: "Persönlichkeit wird erstellt …",
      processing_description: "Ich erstelle gerade den Charakter. Das kann 1-2 Minuten dauern …",
      processing_footer: "Das Ergebnis kann unerwartet ausfallen. Bei Bedarf kannst du es neu generieren.",
      generation_failed_title: "Generierung fehlgeschlagen",
      generation_failed_description:
        "Die Persönlichkeit konnte nicht erstellt werden: {error}\n\nVersuche es mit anderen Eingaben oder prüfe deinen API-Schlüssel.",
      vision_caption_failed_title: "Avatarbeschreibung fehlgeschlagen",
      vision_caption_failed_description:
        "Dein Bildanalysemodell (**{vision_model_name}** bei {vision_provider}) konnte den hochgeladenen Avatar nicht beschreiben.\n\n**Deine Möglichkeiten:**\n1. Prüfe den API-Schlüssel des Anbieters unter `/providers`.\n2. Entferne das Bild und starte die Generierung erneut.\n3. Wähle unter `/config` > Modelle ein anderes Bildanalysemodell.",
      validation_failed_title: "Prüfung fehlgeschlagen",
      validation_failed_description: "Die erzeugten Persönlichkeitsdaten sind ungültig. Versuche es erneut.",
      image_processing_failed_title: "Bildverarbeitung fehlgeschlagen",
      image_processing_failed_description:
        "Das hochgeladene Bild konnte nicht verarbeitet werden. Versuche es mit einem anderen Bild.",
      avatar_fetch_failed_title: "Avatar nicht abrufbar",
      avatar_fetch_failed_description:
        "Der Serveravatar konnte für den Export nicht abgerufen werden. Lade stattdessen ein Bild hoch.",
      metadata_embed_failed_title: "Export fehlgeschlagen",
      metadata_embed_failed_description:
        "Die Persönlichkeitsdaten konnten nicht ins Bild eingebettet werden. Versuche es erneut.",
      success_title: "{character_name} generiert!",
      success_description:
        "Ich habe eine Persona für **{character_name}** erstellt!\n**Vorschau der Eigenschaften:**\n{attribute_preview}\n**Beispieldialoge:**\n{dialogue_preview}",
      success_next_steps_title: "Nächste Schritte",
      success_next_steps_description:
        "1. Lade rechts die angehängte PNG-Datei herunter.\n2. Importiere sie mit `/persona import`.\nOder klicke auf „Importieren“.",
      success_next_steps_description_dm:
        "1. Lade die angehängte PNG-Datei herunter.\n2. Importiere sie mit `/persona import`.\n3. Führe `/refresh` aus, um meine neue Persönlichkeit zu übernehmen.",
      success_next_steps_footer: "Danach kannst du mich unter `/config` weiter anpassen.",
      avatar_update_skipped_dm:
        "Beim Import in Direktnachrichten lassen sich Avatar und Spitzname nicht aktualisieren.",
    },
    create: {
      description: "Erstelle selbst eine einfache Persönlichkeitsvorlage.",
      modal: {
        title: "Persona erstellen",
        character_name_label: "Charaktername",
        character_name_description:
          "Namen mit „,“ oder „、“ trennen. Alle sind Auslöser, der erste ist Anzeigename (max. 32 Zeichen).",
        character_name_placeholder: "z. B. Mirri, Miri, ミリ",
        character_desc_label: "Charakterbeschreibung",
        character_desc_placeholder: "Beschreibe deinen Charakter (Persönlichkeit, Aussehen, Vorgeschichte usw.).",
        example_user_label: "Beispielnachricht",
        example_user_description:
          "Weitere Beispiele später unter /config > Persona > Identität & Persönlichkeit hinzufügen",
        example_user_placeholder: "Hallo {bot}!",
        example_bot_label: "Beispielantwort des Bots",
        example_bot_placeholder: "Hi {user}! Geht’s dir gut?",
        file_upload_label: "Charakterbild (optional)",
        file_upload_description: "Lade ein Bild für den Charakterexport hoch.",
      },
      field_character_name: "Charaktername",
      field_character_desc: "Charakterbeschreibung",
      field_example_user: "Beispielnachricht",
      field_example_bot: "Beispielantwort des Bots",
      invalid_image_title: "Ungültiges Bild",
      invalid_image_description: "Lade eine gültige Bilddatei hoch (PNG, JPG, JPEG usw.).",
      error_file_too_large: "Das Avatarbild darf höchstens {max_size} MB groß sein.",
      error_download_timeout: "Zeitüberschreitung beim Avatar-Download. Versuche es erneut.",
      error_download_failed: "Das Avatarbild konnte nicht heruntergeladen werden.",
      desc_too_long_title: "Beschreibung zu lang",
      desc_too_long_description:
        "Die Charakterbeschreibung ist mit {current_length} Zeichen zu lang. Erlaubt sind höchstens {max_allowed} Zeichen.",
      example_user_too_long_title: "Beispielnachricht zu lang",
      example_user_too_long_description:
        "Die Beispielnachricht ist mit {current_length} Zeichen zu lang. Erlaubt sind höchstens {max_allowed} Zeichen.",
      example_bot_too_long_title: "Beispielantwort zu lang",
      example_bot_too_long_description:
        "Die Beispielantwort des Bots ist mit {current_length} Zeichen zu lang. Erlaubt sind höchstens {max_allowed} Zeichen.",
      validation_failed_title: "Prüfung fehlgeschlagen",
      validation_failed_description: "Die Vorlagendaten sind ungültig. Versuche es erneut.",
      image_processing_failed_title: "Bildverarbeitung fehlgeschlagen",
      image_processing_failed_description:
        "Das hochgeladene Bild konnte nicht verarbeitet werden. Versuche es mit einem anderen Bild.",
      avatar_fetch_failed_title: "Avatar nicht abrufbar",
      avatar_fetch_failed_description:
        "Der Serveravatar konnte für den Export nicht abgerufen werden. Lade stattdessen ein Bild hoch.",
      metadata_embed_failed_title: "Export fehlgeschlagen",
      metadata_embed_failed_description:
        "Die Persönlichkeitsdaten konnten nicht ins Bild eingebettet werden. Versuche es erneut.",
      success_title: "{character_name} erstellt!",
      success_description: "**Beschreibung:**\n{character_description}",
      success_dialogue_title: "Beispieldialog",
      success_next_steps_title: "Nächste Schritte",
      success_next_steps_description:
        "1. Lade rechts die angehängte PNG-Datei herunter.\n2. Importiere sie mit `/persona import`.\nOder klicke auf „Importieren“.",
      success_next_steps_footer: "Danach kannst du mich unter `/config` weiter anpassen.",
      avatar_update_skipped_dm: "Avatar und Spitzname lassen sich in Direktnachrichten nicht aktualisieren.",
    },
  },
};
