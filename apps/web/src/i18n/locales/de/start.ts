export const start = {
  title: 'Studienplan anlegen',
  intro:
    'Wähle deinen Studiengang und deinen Studienbeginn. Die Module werden nach dem Studienverlaufsplan in Semester sortiert, danach verschiebst du sie frei.',
  highlights: {
    noAccount: 'Kein Konto nötig',
    local: 'Plan bleibt in deinem Browser',
    editable: 'Jederzeit änderbar',
  },
  methods: {
    label: 'So legst du deinen Studiengang an',
    template: 'Vorlage',
    file: 'Datei',
    llm: 'Mit KI',
  },
  llm: {
    progress: 'Fortschritt',
    done: 'erledigt',
    steps: {
      describe: 'Beschreiben',
      prompt: 'Prompt nutzen',
      answer: 'Antwort prüfen',
      create: 'Plan anlegen',
    },
  },
  other: {
    heading: 'Oder so starten',
    exampleTitle: 'Erst mal ausprobieren',
    importTitle: 'Gesicherten Plan öffnen',
  },
  loadError:
    'Dein gespeicherter Plan konnte nicht gelesen werden. Eine Kopie der Daten bleibt im Browser erhalten. Du kannst einen exportierten Plan importieren oder neu beginnen.',
  dismiss: 'Ausblenden',
  tryExample: 'Mit Beispiel ausprobieren',
  exampleNote:
    'Das Beispiel ist ein frei erfundener Informatik-Studiengang, der auf keiner echten Prüfungsordnung basiert. Dein Plan beginnt damit im aktuellen oder nächsten Wintersemester.',
  startTerm: 'Studienbeginn',
  winter: 'Wintersemester',
  summer: 'Sommersemester',
  year: 'Jahr',
  semesterTerm: '{{number}}. Semester: {{term}}',
  import: 'Gesicherten Plan wiederherstellen',
  importNote:
    'Für eine Plan-Datei, die du vorher über „Exportieren“ gespeichert hast. Sie enthält deinen ganzen Plan mit Noten und Platzierungen. Eine Studiengangsdatei vom Sprachmodell lädst du dagegen oben im Reiter „Datei“.',
  presets: {
    heading: 'Studiengang auswählen',
    intro:
      'Für einige Studiengänge gibt es fertige Vorlagen. Such nach Hochschule, Studiengang, Abschluss oder Version der Prüfungsordnung.',
    label: 'Studiengang suchen',
    placeholder: 'z. B. Informatik Hannover',
    hint: 'Mit den Pfeiltasten wählst du einen Treffer aus, mit Enter übernimmst du ihn.',
    results_one: '{{count}} Studiengang gefunden',
    results_other: '{{count}} Studiengänge gefunden',
    noMatches: 'Kein Studiengang passt zu deiner Suche.',
    loading: 'Studiengänge werden geladen…',
    empty: 'Noch sind keine Studiengänge hinterlegt.',
    loadError:
      'Die Studiengänge konnten gerade nicht geladen werden. Du kannst deinen Studiengang trotzdem in den Reitern oben aus einer Datei laden oder mit einem Sprachmodell erstellen.',
    loadingPreset: 'Studiengang wird geladen…',
    presetError:
      'Dieser Studiengang konnte nicht geladen werden. Wähle ihn noch einmal aus, um es erneut zu versuchen.',
    alternatives:
      'Dein Studiengang ist nicht dabei? Lade eine Studiengangsdatei oder erstelle sie mit einem Sprachmodell, beides in den Reitern oben.',
  },
  programmeFile: {
    heading: 'Studiengang aus Datei laden',
    intro:
      'Du hast schon eine Studiengangsdatei, zum Beispiel die programme.json, die ein Sprachmodell mit unserem Prompt erstellt hat, oder eine Datei von jemandem aus deinem Studiengang? Dann lade sie direkt hier. Hochschule, Studiengang und Abschluss stehen in der Datei, du musst sie nicht eingeben.',
    choose: 'Studiengangsdatei auswählen',
    fileInput: 'Studiengangsdatei (JSON) auswählen',
    loaded: 'Geladen: {{name}}',
    notABackup:
      'Die Datei enthält nur Module und Regeln des Studiengangs, keine Noten. Daraus entsteht ein neuer, leerer Plan.',
    readError: 'Die Datei konnte nicht gelesen werden.',
  },
  orSteps:
    'Kein passender Studiengang dabei? Erstelle ihn in vier Schritten mit einem Sprachmodell deiner Wahl, zum Beispiel ChatGPT, Claude oder Gemini.',
  haveAccount: 'Schon ein Konto?',
  signIn: 'Anmelden',
  backToPlan: 'Zurück zu deinem Plan',
  replace: {
    title: 'Bestehenden Plan ersetzen?',
    description:
      'In diesem Browser gibt es schon einen Plan. Der neue Plan ersetzt ihn mitsamt allen eingetragenen Noten. Exportiere den alten Plan vorher, wenn du ihn behalten willst.',
    confirm: 'Ersetzen',
  },
  replaceLinked: {
    title: 'Neuen Plan öffnen?',
    description:
      'Dein bisheriger Plan bleibt samt Noten in deinem Konto gespeichert. In diesem Browser öffnet sich der neue Plan. Er kommt als eigener Plan in dein Konto, solange dort noch Platz ist.',
    confirm: 'Neuen Plan öffnen',
  },
  replaceUnreadable: {
    title: 'Nicht lesbaren Plan ersetzen?',
    description:
      'Dein gespeicherter Plan ließ sich nicht lesen. Der neue Plan tritt an seine Stelle. Lade die alten Daten vorher herunter, wenn du sie behalten willst.',
    confirm: 'Neuen Plan öffnen',
  },
  openFailed:
    'Das hat nicht geklappt, weil dein Konto gerade nicht erreichbar ist. Dein bisheriger Plan ist unverändert. Prüfe deine Internetverbindung und versuche es noch einmal.',
  openFailedSignedOut:
    'Das hat nicht geklappt, weil du nicht mehr angemeldet bist. Dein bisheriger Plan ist unverändert. Melde dich wieder an und versuche es dann noch einmal.',
}
