/**
 * Impressum and Datenschutzerklärung. The German text is legally binding; English is a courtesy translation.
 * One key per paragraph or list item. Tags such as <hosting/> are filled by the page with operator details.
 */
export const legal = {
  backToApp: 'Zur Startseite',
  eyebrow: 'Rechtliches',
  contents: 'Inhalt',
  incomplete:
    'Diese Seite ist noch nicht vollständig: Angaben zum Betreiber fehlen. Vor der Veröffentlichung müssen sie in der Konfiguration eingetragen werden.',
  courtesyTranslation: {
    note: 'Dies ist eine unverbindliche Übersetzung. Rechtlich verbindlich ist allein die deutsche Fassung.',
    switchToGerman: 'Deutsche Fassung anzeigen',
  },
  placeholders: {
    name: 'Vor- und Nachname',
    street: 'Straße und Hausnummer',
    postalCity: 'PLZ und Ort',
    email: 'E-Mail-Adresse',
    phone: 'Telefonnummer',
    hostingProvider: 'Hosting-Anbieter',
    mailProvider: 'E-Mail-Versanddienst',
  },
  labels: {
    email: 'E-Mail:',
    phone: 'Telefon:',
  },
  impressum: {
    title: 'Impressum',
    operatorHeading: 'Angaben gemäß § 5 DDG',
    contactHeading: 'Kontakt',
    contactForm: 'Du kannst uns auch über das <form>Kontaktformular</form> schreiben.',
    programmeDataHeading: 'Hinweis zu den Studiengangsdaten',
    programmeData:
      'Die Studiengangsvorlagen werden nach bestem Wissen aus den öffentlich zugänglichen Prüfungsordnungen und Modulkatalogen der Hochschulen erstellt. Maßgeblich sind allein die amtlichen Dokumente der jeweiligen Hochschule. Der berechnete Notenschnitt ist eine unverbindliche Vorschau.',
  },
  privacy: {
    title: 'Datenschutzerklärung',
    controller: {
      heading: '1. Verantwortlich',
    },
    summary: {
      heading: '2. Das Wichtigste in Kürze',
      guest: 'Ohne Konto bleibt dein Plan nur in deinem Browser und wird nicht an uns übertragen.',
      account:
        'Mit Konto speichern wir deine E-Mail-Adresse, einen verschlüsselten Passwort-Hash, deine Pläne und Informationen zu deinen Anmeldungen. Deine Noten verschlüsselt dein Browser, bevor er sie speichert; wir können sie nicht lesen.',
      noTracking:
        'Es gibt keine Werbung, kein Tracking, keine Analyse-Werkzeuge und keine eingebundenen Inhalte von Drittanbietern wie Schriften oder Skripte.',
      cookie: 'Cookies setzen wir erst, wenn du dich anmeldest, und nur für die Anmeldung.',
      calendar:
        'Verbindest du deinen Stud.IP-Stundenplan, speichern wir die Links verschlüsselt und die Termine, um daraus deine Kalender-Abos zu erzeugen.',
      sharing:
        'Teilst du einen Plan per Link, sieht man darüber Semester und Module, aber nie deine Ergebnisse oder Noten.',
      assistant:
        'Den Studienassistenten nutzt du freiwillig. Das Sprachmodell bekommt über OpenRouter nur die Studiengangsdaten deines Plans und deine Fragen, nie deine Noten. Gespräche speichern wir nicht.',
      contact:
        'Schreibst du uns über das Kontaktformular, geht deine Nachricht per E-Mail an unser Postfach; in der App speichern wir sie nicht.',
      selfService: 'Du kannst deine Daten jederzeit selbst herunterladen und dein Konto selbst löschen.',
    },
    website: {
      heading: '3. Aufruf der Website',
      serverLogs:
        'Beim Aufruf der Seite verarbeitet der Server technisch notwendige Verbindungsdaten wie deine IP-Adresse, den Zeitpunkt und die aufgerufene Adresse, damit die Seite ausgeliefert werden kann (Art. 6 Abs. 1 lit. f DSGVO). Der vorgeschaltete Webserver (kamal-proxy) protokolliert jede Anfrage mit deiner IP-Adresse, dem Zeitpunkt, der vollständigen aufgerufenen Adresse und der Kennung deines Browsers. Bei geheimen Links, etwa zu geteilten Plänen, Kalender-Abos, zum Zurücksetzen des Passworts oder zum Abbestellen von E-Mails, steht damit auch der geheime Teil im Protokoll. Dieses Protokoll ist nicht zeitlich, sondern nur in der Größe begrenzt: Es umfasst höchstens eine Datei von 10 MB; ist sie voll, entfallen die älteren Einträge. IP-Adressen speichern wir außerdem bei den unter 5. beschriebenen Anmeldungen und in den unter 11. beschriebenen Zählern zum Schutz vor Missbrauch.',
      appLogs:
        'Die Anwendung selbst protokolliert Anfragen nur mit Methode, Pfad, Statuscode und Dauer, ohne IP-Adressen, ohne den geheimen Teil solcher Links und ohne Inhalte. Diese technischen Protokolle haben eine feste Maximalgröße; ältere Einträge werden automatisch überschrieben.',
      hosting:
        'Der Server wird betrieben bei: <hosting/>. Der Anbieter verarbeitet die Daten in unserem Auftrag (Art. 28 DSGVO).',
    },
    guest: {
      heading: '4. Nutzung ohne Konto',
      storage:
        'Dein Plan, deine Noten, Prüfungstermine und dein Zielschnitt werden im lokalen Speicher deines Browsers (localStorage) abgelegt. Diese Daten verlassen deinen Browser nicht, außer du exportierst sie selbst als Datei oder sicherst sie in einem Konto. Die Speicherung ist für die von dir gewünschte Funktion unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG). Den Plan löschst du in seinem Menü über „Plan löschen…“, alle Daten, indem du die Websitedaten in deinem Browser entfernst. Außerdem merkt sich dein Browser die gewählte Sprache, das Design und die Ansicht deines Plans (localStorage) sowie Entwürfe beim Anlegen oder Aktualisieren eines Studiengangs, bis du den Tab schließt (sessionStorage).',
    },
    account: {
      heading: '5. Nutzung mit Konto',
      intro: 'Wenn du ein Konto erstellst, speichern wir:',
      identity:
        'deine E-Mail-Adresse, einen Anzeigenamen (automatisch der Teil deiner E-Mail-Adresse vor dem @), ob die Adresse bestätigt ist, und wann das Konto angelegt und geändert wurde,',
      password: 'dein Passwort nur als gesalzenen scrypt-Hash, niemals im Klartext,',
      plans:
        'deine Pläne: Studiengang, Module, Semester, Ergebnisse mit allen Prüfungsversuchen, Prüfungstermine und Anerkennungen; Noten und Zielschnitt nur verschlüsselt,',
      reminders: 'ob du E-Mail-Erinnerungen eingeschaltet hast,',
      language:
        'welche Sprache du für die Website gewählt hast, damit wir dir E-Mails in dieser Sprache schicken,',
      sessions:
        'für jede Anmeldung einen zufälligen Sitzungsschlüssel, ihr Ablaufdatum sowie die IP-Adresse und die Browserkennung zum Zeitpunkt der Anmeldung. So kannst du erkennen, wo du angemeldet bist, und Missbrauch lässt sich nachvollziehen.',
      legalBasis:
        'Rechtsgrundlage ist die Erfüllung des Nutzungsvertrags (Art. 6 Abs. 1 lit. b DSGVO). Eine Anmeldung bleibt 30 Tage nach der letzten Nutzung gültig. Alle Kontodaten, Pläne und Anmeldungen werden gelöscht, wenn du dein Konto löschst.',
      adminView:
        'Zur Betreuung des Dienstes sehen wir in einer Verwaltungsansicht deine E-Mail-Adresse, ob sie bestätigt ist, wann du das Konto angelegt und zuletzt genutzt hast, wie viele Pläne und geteilte Links du hast, ob Erinnerungen eingeschaltet sind, ob für dein Konto ein eigenes Planlimit gilt und ob du den Studienassistenten ohne Tageslimit nutzen kannst, aber keine Noten und keine Planinhalte. Auf Anfrage oder bei Missbrauch können wir dort Bestätigungs-E-Mails senden, Links deaktivieren, Anmeldungen beenden und Konten löschen; außerdem können wir das Planlimit eines Kontos ändern und das Tageslimit des Studienassistenten für ein Konto aufheben. Jede solche Aktion protokollieren wir mit der Kontokennung, ohne E-Mail-Adresse, und löschen das Protokoll nach einem Jahr. Rechtsgrundlage ist unser berechtigtes Interesse an einem sicheren und funktionierenden Dienst (Art. 6 Abs. 1 lit. f DSGVO).',
      grades:
        'Noten gehören nicht zu den besonderen Kategorien personenbezogener Daten nach Art. 9 DSGVO. Wir schützen sie trotzdem besonders: Dein Browser verschlüsselt Noten und Zielschnitt (AES-256-GCM), bevor er deinen Plan an uns schickt. Den Schlüssel leitet er bei der Anmeldung aus deinem Passwort ab (PBKDF2 mit 600.000 Durchläufen) und bewahrt ihn nur auf deinen Geräten auf; an uns wird der Schlüssel nie übertragen. Dein Passwort erreicht unseren Server nur bei der Anmeldung zur Prüfung und wird dort ausschließlich als Hash gespeichert. Wir speichern Noten und Zielschnitt daher nur verschlüsselt, können sie nicht lesen und nicht weitergeben. Pläne, die vor Einführung der Verschlüsselung im Konto gespeichert wurden, verschlüsselt dein Browser, sobald du sie angemeldet öffnest. Setzt du dein Passwort zurück, werden alle Geräte abgemeldet und entfernen ihren Schlüssel. Die bis dahin gespeicherten Noten lassen sich dann nur noch mit dem früheren Passwort wiederherstellen. Kennst du es nicht mehr, exportiere deinen Plan vor dem Zurücksetzen auf einem Gerät, auf dem du noch angemeldet bist. Ob ein Modul bestanden ist, welche Prüfungsversuche es gab, Prüfungstermine und Anerkennungen bleiben unverschlüsselt, damit Erinnerungen funktionieren und für bestandene Prüfungen entfallen.',
    },
    sharing: {
      heading: '6. Geteilte Pläne',
      body: 'Wenn du einen Plan teilst, erzeugen wir einen zufälligen Link. Wir speichern davon nur einen Prüfwert (Hash), den Zeitpunkt der Erstellung und ob du ihn deaktiviert hast. Wer den Link kennt, sieht den Namen des Plans, Studiengang, Semester und Module und kann den Plan als eigene Kopie übernehmen. Ergebnisse, Noten, Prüfungstermine, Anerkennungen und Zielschnitt sind nie sichtbar. Du kannst den Link jederzeit deaktivieren; er wird spätestens zusammen mit dem Plan oder deinem Konto gelöscht. Den Eintrag zu einem deaktivierten Link löschen wir auch schon früher, wenn du für den Plan einen neuen Link erzeugst. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO.',
    },
    calendar: {
      heading: '7. Stundenplan-Kalender',
      what: 'Angemeldet kannst du bis zu vier Kalender-Links aus dem Stud.IP deiner Hochschule hinterlegen, jeweils mit einem Namen, wenn du einen vergibst. Jeder Link enthält einen persönlichen Schlüssel. Wir speichern die Links verschlüsselt (AES-256-GCM), zeigen sie auf der Website nicht wieder an und rufen damit etwa stündlich deinen Stundenplan bei Stud.IP ab; dabei übermitteln wir nur den jeweiligen Link selbst. Die Datei, die du über „Daten herunterladen“ bekommst, enthält die Links dagegen im Klartext; bewahre sie sicher auf.',
      stored:
        'Wir speichern die abgerufenen Termine (Titel der Veranstaltung, Zeit, Raum und Beschreibung), deine Auswahl, Kurznamen und Farben, deine Kalender mit ihren Namen und die letzten 50 bemerkten Änderungen. Jeder erfolgreiche Abruf ersetzt die Termine des vorherigen.',
      feeds:
        'Für jeden Kalender erzeugen wir einen geheimen Abo-Link. Wer ihn kennt, sieht die ausgewählten Termine, aber nicht deinen Namen oder deine E-Mail-Adresse. Abo-Links ruft meist der Server deiner Kalender-App ab (zum Beispiel Google oder Apple); was dieser mit den Terminen macht, regeln dessen Datenschutzbestimmungen. Das Protokoll der Anwendung enthält solche Abrufe ohne den geheimen Teil des Links, das unter 3. beschriebene Protokoll des Webservers mit ihm. Du kannst jeden Link jederzeit durch einen neuen ersetzen.',
      alerts:
        'Schaltest du Änderungsmeldungen ein, schicken wir dir eine E-Mail mit Veranstaltung, Zeit und Raum geänderter Termine. Du schaltest sie auf der Kalenderseite oder über den Link in jeder Meldung aus.',
      deletion:
        'Entfernst du einen Link, löschen wir ihn, seine Termine, deine Auswahl, Kurznamen und Farben dazu und die Änderungen, die wir bei ihm bemerkt haben. Kalender, die nur diesen Link zeigen, löschen wir samt ihren Abo-Links. Entfernst du den letzten Link oder löschst du dein Konto, löschen wir alle Kalenderdaten und alle Abo-Links. Rechtsgrundlage ist die Erfüllung des Nutzungsvertrags (Art. 6 Abs. 1 lit. b DSGVO).',
    },
    emails: {
      heading: '8. E-Mails',
      account:
        'Wir schicken dir E-Mails, die für dein Konto nötig sind: die Bestätigung deiner E-Mail-Adresse und Links zum Zurücksetzen deines Passworts (Art. 6 Abs. 1 lit. b DSGVO).',
      reminders:
        'Wenn du auf der Kontoseite E-Mail-Erinnerungen einschaltest, erinnern wir dich an Abmeldefristen und Prüfungstermine, die du in deinen im Konto gespeicherten Plänen eingetragen hast. Die E-Mails enthalten nur Modulnamen und Daten. Damit keine Erinnerung doppelt kommt, speichern wir zu jeder verschickten Erinnerung den Plan, die Modulnummer, die Art und das Datum des Termins sowie den Versandzeitpunkt und löschen diese Einträge 30 Tage nach dem Termin. Du schaltest die Erinnerungen jederzeit auf der Kontoseite oder über den Link in jeder Erinnerung aus. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO.',
      provider:
        'Der Versand aller E-Mails erfolgt über <mail/>, der die Daten in unserem Auftrag verarbeitet (Art. 28 DSGVO).',
    },
    contact: {
      heading: '9. Kontaktformular',
      what: 'Über das <form>Kontaktformular</form> kannst du uns eine Nachricht schicken. Wir übermitteln deine E-Mail-Adresse, deinen Namen, falls du ihn angibst, den Betreff, deine Nachricht und die Sprache der Website per E-Mail an unser Postfach, damit wir dir antworten können. Der Versand erfolgt über den unter 8. genannten E-Mail-Dienst.',
      storage:
        'In der Anwendung speichern wir die Nachricht nicht. Die E-Mail in unserem Postfach und unsere Antwort löschen wir, sobald dein Anliegen erledigt ist, es sei denn, gesetzliche Aufbewahrungspflichten stehen dem entgegen.',
      basis:
        'Rechtsgrundlage ist unser berechtigtes Interesse, Anfragen zu beantworten (Art. 6 Abs. 1 lit. f DSGVO); betrifft deine Anfrage dein Konto, ist es die Erfüllung des Nutzungsvertrags (Art. 6 Abs. 1 lit. b DSGVO).',
    },
    assistant: {
      heading: '10. Studienassistent',
      what: 'Angemeldete Nutzerinnen und Nutzer können einem Studienassistenten Fragen zu ihrem Studiengang stellen. Dafür schicken wir deine Frage, den bisherigen Verlauf des Gesprächs und die Studiengangsdaten deines Plans (Modulnamen, Leistungspunkte, Angaben aus dem Modulkatalog, Bereiche und Regeln der Prüfungsordnung) an OpenRouter, Inc. (USA). OpenRouter leitet die Anfrage an den Anbieter des Sprachmodells weiter, das die Antwort erzeugt. Um Angaben nachzuschlagen, kann das Modell mehrmals nachfragen; auch dabei bekommt es nur diese Studiengangsdaten.',
      models:
        'Welches Sprachmodell antwortet, legen wir in der Verwaltung fest. Je nach Modell verarbeitet ein anderer Anbieter die Anfrage, der seinen Sitz auch außerhalb der EU haben kann. Wir lassen Anfragen nur an Anbieter weiterleiten, die sie nach den Angaben von OpenRouter nicht zum Training verwenden und nicht routinemäßig speichern. Um Missbrauch zu erkennen, zu untersuchen und zu verhindern, können OpenRouter oder der Anbieter Fragen und Antworten nach diesen Angaben trotzdem aufbewahren, ebenso Inhalte, die als mögliche Darstellung sexuellen Kindesmissbrauchs eingestuft werden.',
      never:
        'Deine Noten, Ergebnisse und Prüfungsversuche, Prüfungstermine, Anerkennungen, dein Zielschnitt, von dir angelegte Module, deine Semesterplanung, deine E-Mail-Adresse und dein Name werden nie übermittelt.',
      storage:
        'Wir speichern keine Gespräche: Der Verlauf liegt nur in deinem Browser, bis du ein neues Gespräch beginnst oder die Seite neu lädst. Auf dem Server zählen wir, wie viele Nachrichten dein Konto an einem Tag schickt, um ein Tageslimit durchzusetzen, und löschen diese Zähler nach sieben Tagen. Hebt ein Admin das Tageslimit für dein Konto auf, speichern wir das in deinem Konto; Admins nutzen den Assistenten immer ohne Tageslimit. Im Browser merken wir uns, dass du den Hinweis vor der ersten Nutzung bestätigt hast.',
      statistics:
        'Für die Verwaltung zählen wir außerdem je Tag und Sprachmodell, wie viele Fragen gestellt wurden und wie viele davon nicht beantwortet werden konnten, wie viele Anfragen an das Modell nötig waren, wie viele Tokens verbraucht wurden und was das gekostet hat. Diese Zahlen haben keinen Bezug zu einem Konto und werden nach 400 Tagen gelöscht. Schlägt eine Anfrage fehl, protokollieren wir die Art des Fehlers und die Fehlermeldung von OpenRouter, nie deine Frage oder eine Antwort.',
      basis:
        'Die Nutzung ist freiwillig; schreib keine persönlichen Daten in deine Fragen. Rechtsgrundlage ist deine Einwilligung (Art. 6 Abs. 1 lit. a DSGVO), die du mit der Bestätigung des Hinweises erteilst. Du kannst sie jederzeit mit Wirkung für die Zukunft widerrufen, indem du den Assistenten nicht mehr nutzt. Die Antworten sind unverbindlich.',
      transfer:
        'OpenRouter hat seinen Sitz in den USA, und auch die Anbieter der Sprachmodelle können außerhalb der EU sitzen. Deine Fragen und die Studiengangsdaten werden dadurch in Drittländer übermittelt, in denen möglicherweise kein Datenschutzniveau wie in der EU besteht; unter Umständen können dort Behörden auf die Daten zugreifen, ohne dass dir wirksame Rechtsbehelfe zur Verfügung stehen. Mit der Bestätigung des Hinweises willigst du ausdrücklich auch in diese Übermittlung ein (Art. 49 Abs. 1 lit. a DSGVO).',
    },
    abuse: {
      heading: '11. Schutz vor Missbrauch',
      body: 'Um wiederholte Anmeldeversuche und andere automatisierte Angriffe auf Konten zu begrenzen, speichern wir kurzzeitig einen Zähler je IP-Adresse (bei IPv6 je Adressbereich) und aufgerufener Anmeldefunktion. Abrufe geteilter Pläne und Nachrichten über das Kontaktformular begrenzen wir ebenso; dafür werden Zähler je IP-Adresse nur im Arbeitsspeicher gehalten, nach wenigen Minuten verworfen und nicht dauerhaft gespeichert. Rechtsgrundlage ist unser berechtigtes Interesse an einem sicheren Dienst (Art. 6 Abs. 1 lit. f DSGVO).',
    },
    cookies: {
      heading: '12. Cookies',
      body: 'Nach der Anmeldung setzen wir ein Cookie mit deinem Sitzungsschlüssel, damit du angemeldet bleibst. Es ist für die Anmeldung unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG) und wird beim Abmelden entfernt. Ein zweites, signiertes Cookie enthält die Angaben zu deiner Anmeldung und deinem Konto, damit der Server sie nicht bei jeder Anfrage nachschlagen muss. Es gilt fünf Minuten, wird bei Bedarf erneuert und beim Abmelden ebenfalls entfernt. Weitere Cookies verwenden wir nicht.',
    },
    rights: {
      heading: '13. Deine Rechte',
      list: 'Du hast das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18) und Datenübertragbarkeit (Art. 20). Gegen Verarbeitungen auf Grundlage berechtigter Interessen kannst du Widerspruch einlegen (Art. 21).',
      selfService:
        'Auskunft und Datenübertragbarkeit bekommst du jederzeit selbst über „Daten herunterladen“, und dein Konto löschst du selbst, beides auf der <account>Kontoseite</account>. Für alles andere schreib an die oben genannte E-Mail-Adresse oder nutze das <contact>Kontaktformular</contact>.',
      complaint:
        'Du kannst dich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren (Art. 77 DSGVO), zum Beispiel bei der für deinen Wohnort zuständigen.',
    },
    misc: {
      heading: '14. Sonstiges',
      body: 'Die Nutzung ist freiwillig. Ein Konto brauchst du nur, wenn du deinen Plan auf mehreren Geräten nutzen oder teilen, dich per E-Mail erinnern lassen, den Stundenplan-Kalender verwenden oder den Studienassistenten fragen möchtest. Es findet keine automatisierte Entscheidungsfindung und kein Profiling statt.',
    },
    updated: 'Stand: Dezember 2026',
  },
}
