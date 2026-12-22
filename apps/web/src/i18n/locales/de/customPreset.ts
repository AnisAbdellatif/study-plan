export const customPreset = {
  copied: 'Kopiert',
  copyFailed: 'Kopieren hat nicht geklappt. Markiere den Text und kopiere ihn selbst.',
  describe: {
    heading: '1. Studiengang beschreiben',
    university: 'Hochschule',
    programme: 'Studiengang',
    degree: 'Abschluss',
    poVersion: 'Version der Prüfungsordnung (optional)',
    poVersionHint: 'z. B. PO 2024',
    generate: 'Prompt erstellen',
    regenerate: 'Prompt aktualisieren',
    changed: 'Du hast deine Angaben geändert. Aktualisiere den Prompt, damit er dazu passt.',
  },
  prompt: {
    heading: '2. Prompt an ein Sprachmodell geben',
    stepCopy: 'Kopiere den Prompt oder lade ihn als Datei herunter.',
    stepOpen:
      'Öffne ein Sprachmodell deiner Wahl, das PDFs lesen kann, zum Beispiel ChatGPT, Claude, Gemini oder Le Chat.',
    stepAttach:
      'Hänge die Prüfungsordnung (mit Änderungssatzungen und Anlagen) und den Modulkatalog bzw. das Modulhandbuch an, dazu den Studienverlaufsplan, falls er ein eigenes Dokument ist.',
    stepSend: 'Schick den Prompt ab.',
    stepAnswer:
      'Lade die JSON-Datei herunter, wenn das Sprachmodell eine erstellt hat, und lade sie unten mit „Antwort-Datei laden“. Sonst kopiere die komplette Antwort und füge sie unten ein.',
    label: 'Prompt',
    copy: 'Prompt kopieren',
    download: 'Als Datei herunterladen',
    english:
      'Der Prompt ist absichtlich auf Englisch, weil Sprachmodelle englischen Anweisungen am zuverlässigsten folgen. Namen und Texte bleiben trotzdem in der Sprache deiner Dokumente.',
    privacy:
      'Der Studienplaner schickt nichts an ein Sprachmodell. Du wählst das Modell selbst aus. Lies dir seine Datenschutzbedingungen durch, bevor du Dokumente hochlädst.',
  },
  answer: {
    heading: '3. Antwort einfügen',
    label: 'Antwort des Sprachmodells',
    loadFile: 'Antwort-Datei laden',
    fileHint:
      'Hat das Sprachmodell eine Datei erstellt (meist programme.json), lädst du sie hier statt die Antwort einzufügen. Hochschule und Studiengang kommen dann aus Schritt 1.',
    fileInput: 'Datei mit der Antwort auswählen',
    fileError: 'Die Datei konnte nicht gelesen werden.',
    check: 'Antwort prüfen',
  },
  errors: {
    title: 'Die Antwort passt noch nicht',
    empty: 'Das Antwortfeld ist leer. Füge die komplette Antwort des Sprachmodells ein.',
    no_json:
      'In der Antwort steht kein JSON. Vielleicht hat das Sprachmodell eine Rückfrage gestellt oder die Dokumente nicht lesen können. Lies seine Antwort und bitte es, das JSON zu liefern.',
    invalid_json:
      'Das JSON in der Antwort ist fehlerhaft, zum Beispiel unvollständig oder mit fehlenden Anführungszeichen. Oft wurde die Antwort mittendrin abgeschnitten.',
    invalid_preset: 'Das JSON passt nicht zum erwarteten Aufbau.',
    technicalDetails: 'Technische Details (auf Englisch):',
    more_one: 'und {{count}} weitere Stelle',
    more_other: 'und {{count}} weitere Stellen',
    report: 'Fehlerbericht zum Markieren und Kopieren',
    copyReport: 'Fehlerbericht für das Sprachmodell kopieren',
    reportHint: 'Schick den Fehlerbericht im selben Chat ab und füge die neue Antwort oben ein.',
  },
  preview: {
    title: 'Die Antwort passt',
    intro: 'Das hat das Sprachmodell aus deinen Dokumenten gelesen:',
    programme: 'Studiengang',
    degree: 'Abschluss',
    university: 'Hochschule',
    poVersion: 'Prüfungsordnung',
    handbookVersion: 'Modulhandbuch',
    standardSemesters: 'Regelstudienzeit',
    semesterCount_one: '{{count}} Semester',
    semesterCount_other: '{{count}} Semester',
    totalCredits: 'Gesamtumfang',
    modules: 'Module',
    moduleCount_one: '{{count}} Modul, davon {{graded}} benotet und {{ungraded}} unbenotet',
    moduleCount_other: '{{count}} Module, davon {{graded}} benotet und {{ungraded}} unbenotet',
    details: 'Modulbeschreibungen',
    detailsCount_one: '{{count}} von {{total}} Modulen mit Angaben aus dem Modulhandbuch',
    detailsCount_other: '{{count}} von {{total}} Modulen mit Angaben aus dem Modulhandbuch',
    areas: 'Bereiche',
    areaMin: '{{name}}: mindestens {{min}} {{label}}',
    areaRange: '{{name}}: {{min}} bis {{max}} {{label}}',
    areaChoice: 'Eins davon wählen: {{areas}}',
    areaChoiceOptional: 'Höchstens eins davon wählen: {{areas}}',
    rounding: 'Endnote',
    examRules: 'Prüfungen',
    withdrawal_one: 'Abmeldefrist: {{count}} Tag vor der Prüfung',
    withdrawal_other: 'Abmeldefrist: {{count}} Tage vor der Prüfung',
    attempts_one: '{{count}} Versuch pro Prüfung',
    attempts_other: '{{count}} Versuche pro Prüfung',
    warningsTitle: 'Bitte prüfen',
    notes: 'Hinweise des Sprachmodells',
    checkHint:
      'Vergleiche das Ergebnis mit deiner Prüfungsordnung. Wenn etwas nicht stimmt, beschreib dem Sprachmodell den Fehler im selben Chat und füge die korrigierte Antwort oben neu ein.',
    downloadTemplate: 'Vorlage herunterladen (JSON)',
  },
  warnings: {
    modules_without_area_one: '{{count}} Modul gehört zu keinem Bereich: {{codes}}',
    modules_without_area_other: '{{count}} Module gehören zu keinem Bereich: {{codes}}',
    modules_without_semester_one:
      '{{count}} Modul hat kein empfohlenes Semester und landet unter „Nicht eingeplant“: {{codes}}',
    modules_without_semester_other:
      '{{count}} Module haben kein empfohlenes Semester und landen unter „Nicht eingeplant“: {{codes}}',
    modules_without_details_one: '{{count}} Modul hat keine Angaben aus dem Modulhandbuch: {{codes}}',
    modules_without_details_other: '{{count}} Module haben keine Angaben aus dem Modulhandbuch: {{codes}}',
    not_in_average_one:
      '{{count}} benotetes Modul fehlt in der Notenberechnung und zählt nicht zur Durchschnittsnote: {{codes}}',
    not_in_average_other:
      '{{count}} benotete Module fehlen in der Notenberechnung und zählen nicht zur Durchschnittsnote: {{codes}}',
  },
  replace: {
    title: 'Vorlage ersetzen?',
    description:
      'Die Vorlage {{name}} bekommt die Daten aus der Datei „{{file}}“. Das lässt sich nicht rückgängig machen. Bestehende Pläne bleiben, wie sie sind.',
    confirm: 'Ersetzen',
  },
  create: {
    heading: '4. Plan anlegen',
    submit: 'Plan anlegen',
  },
  update: {
    title: 'Studiengangsdaten aktualisieren',
    back: 'Zurück zu deinem Plan',
    intro:
      'Hier liest ein Sprachmodell die aktuellen Dokumente deines Studiengangs neu aus. Bevor sich dein Plan ändert, siehst du genau, was sich ändert. Das brauchst du zum Beispiel:',
    whenNewPo: 'wenn für dich eine neue Prüfungsordnung gilt,',
    whenHandbook: 'wenn das Modulhandbuch aktualisiert wurde,',
    whenCorrection: 'wenn in deinem Plan etwas falsch ausgelesen wurde.',
    describeIntro:
      'Die Angaben stammen aus deinem Plan „{{plan}}“. Korrigiere sie, falls sich etwas geändert hat.',
    poVersionHint:
      'Aktuell: {{poVersion}}. Lass das Feld leer, dann übernimmt das Sprachmodell die Version aus den neuen Dokumenten.',
    promptNote:
      'Der Prompt enthält die Module deines Plans. Das Sprachmodell behält ihre Modulnummern bei, damit deine Ergebnisse erhalten bleiben.',
    changesHeading: '4. Änderungen prüfen',
    kept: 'Noten, Platzierungen und Prüfungstermine bleiben erhalten, wo sie noch passen.',
    noChanges: 'Mit dieser Antwort ändert sich nichts an deinem Plan.',
    submit: 'Plan aktualisieren',
    confirmTitle: 'Plan aktualisieren?',
    confirmDescription:
      'Dein Plan wird auf die neuen Studiengangsdaten umgestellt. Exportiere ihn vorher, wenn du den alten Stand behalten willst.',
    confirm: 'Aktualisieren',
    announced: 'Plan auf {{poVersion}} aktualisiert',
  },
}
