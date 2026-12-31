export default {
  roll: {
    description: "Würfle für Tabletop- und Rollenspiele.",
    dice_description: "Würfelangabe, z. B. 3d4 oder 1d20+5 (Standard: 1d20).",
    mode_description: "Würfle normal oder nimm bei zwei W20 das höhere oder niedrigere Ergebnis.",
    reason_description: "Kurzbeschreibung des Wurfs, z. B. Heimlichkeitsprobe.",
    visibility_description: "Wer darf das Ergebnis sehen und soll der Bot es im Gespräch berücksichtigen?",
    normal_option: "Normal",
    advantage_option: "Vorteil",
    disadvantage_option: "Nachteil",
    public_option: "Öffentlich",
    hidden_option: "Verdeckt",
    shared_option: "Öffentlich + Bot",
    title: "🎲 Würfelwurf",
    rolled: "**{actor}** würfelt `{dice}`:",
    rolled_with_reason: "**{actor}** würfelt `{dice}` für *{reason}*:",
    advantage_line: "Vorteil: {rolls}{modifier}",
    disadvantage_line: "Nachteil: {rolls}{modifier}",
    calculation_line: "Berechnung: {calculation}",
    footer_public: "Öffentlich • Nicht mit dem Bot geteilt",
    footer_hidden: "Verdeckt • Nur für dich sichtbar",
    footer_shared: "Öffentlich • Mit dem Bot geteilt",
    invalid_title: "Ungültiger Würfelwurf",
    invalid_input:
      "Gib die Würfel mit bis zu 64 Zeichen an (z. B. `1d20+5`). Wähle einen gültigen Modus und beschreibe den Wurf in höchstens 100 Zeichen.",
    invalid_notation:
      "Gib eine einzelne Würfelgruppe mit optionalem Modifikator an, z. B. `d20`, `3d4`, `2d6+3` oder `1d20-2`.",
    invalid_limits:
      "Verwende 1 bis 100 Würfel mit je 2 bis 1.000 Seiten und einen Modifikator von -10.000 bis +10.000, z. B. `2d6+3`.",
    invalid_mode: "Für Vorteil oder Nachteil brauchst du `1d20`, optional mit Modifikator, z. B. `1d20+5`.",
    invalid_visibility: "Wähle „Öffentlich“, „Verdeckt“ oder „Öffentlich + Bot“.",
  },
};
