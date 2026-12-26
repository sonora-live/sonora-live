// Italian. Keyed by the English text the code passes to t() or tn() (see i18n.ts), like fr.ts;
// tests/unit/i18n.test.ts checks that none is missing or left over and that the {placeholders} match.

export const IT: Record<string, string> = {
  'You left the lesson': 'Hai lasciato la lezione',
  'Camera and microphone are off. The room stays open for the others.':
    'Fotocamera e microfono sono spenti. La stanza resta aperta per gli altri.',
  'Rejoin {code}': 'Rientra in {code}',
  'Back to room {code}': 'Torna alla stanza {code}',
  'New room': 'Nuova stanza',
  'Something not right? Tell us': 'Qualcosa non va? Diccelo',
  Close: 'Chiudi',
  'QR code of the room link': 'Codice QR del link della stanza',
  Dismiss: 'Chiudi',
  'Good connection': 'Buona connessione',
  'Fair connection': 'Connessione discreta',
  'Poor connection': 'Connessione scarsa',
  Connection: 'Connessione',
  'Your browser is asking': 'Il browser ti chiede il permesso',
  'Allow notifications in its request, at the top of the window or behind the bell in the address bar.':
    'Consenti le notifiche nella sua richiesta, in cima alla finestra o dietro la campanella nella barra degli indirizzi.',
  'Notifications are blocked': 'Le notifiche sono bloccate',
  'Allow them for this site from the icon at the left of the address bar, then come back.':
    'Consentile per questo sito dall’icona a sinistra della barra degli indirizzi, poi torna qui.',
  'Allow them for this app in the settings of your device, then come back.':
    'Consentile per questa app nelle impostazioni del tuo dispositivo, poi torna qui.',
  'Open this page in the browser itself, allow them there from the icon at the left of the address bar, then come back.':
    'Apri questa pagina nel browser stesso, consentile lì dall’icona a sinistra della barra degli indirizzi, poi torna qui.',
  'Link copied': 'Link copiato',
  'Send it to your teacher or student. They open it and they are in.':
    'Mandalo al tuo insegnante o allievo: basta aprirlo per entrare.',
  'Could not copy': 'Impossibile copiare',
  'Sonora Live lesson': 'Lezione Sonora Live',
  'Join my music lesson on Sonora Live (room {code}):':
    'Entra nella mia lezione di musica su Sonora Live (stanza {code}):',
  'Invite to this lesson': 'Invita a questa lezione',
  'This room code is not complete, or has a letter that no code uses. Check it, or empty the field.':
    'Questo codice della stanza non è completo, o ha una lettera che nessun codice usa. Controllalo o svuota il campo.',
  'The link you opened is not complete, or has a wrong letter. Ask for it again, or correct the code here.':
    'Il link che hai aperto non è completo, o ha una lettera sbagliata. Fattelo mandare di nuovo o correggi il codice qui.',
  'Room code': 'Codice stanza',
  'Room link': 'Link della stanza',
  'Copy link': 'Copia link',
  'Share…': 'Condividi…',
  'Who can join': 'Chi può entrare',
  'Limit the room to {n} people': 'Limita la stanza a {n} persone',
  'Anyone else with the link has to knock; someone inside can let them in.':
    'Chiunque altro abbia il link deve bussare; chi è dentro può farlo entrare.',
  'Anyone with the link or the code can join.': 'Chiunque abbia il link o il codice può entrare.',
  'Room size': 'Capienza della stanza',
  '{n} person here now, everyone included': '{n} persona presente, tutti compresi',
  '{n} people here now, everyone included': '{n} persone presenti, tutti compresi',
  'Allow one person fewer': 'Una persona in meno',
  'Allow one more person': 'Una persona in più',
  'Everyone in the room can change this.': 'Chiunque nella stanza può cambiarlo.',
  'Only you can change this while you hold the controls.': 'Solo tu puoi cambiarlo finché tieni i comandi.',
  'Rooms are private by design: the code is only known to the people you send it to, and everything travels end-to-end encrypted.':
    'Le stanze sono private per natura: il codice lo conosce solo chi lo riceve da te, e tutto viaggia con crittografia end-to-end.',
  'Sonora Live installed': 'Sonora Live è installata',
  'Open it from your home screen or apps.': 'Aprila dalla schermata Home o dalle app.',
  'Add to Home Screen': 'Aggiungi a Home',
  'Tap the Share button in Safari, then “Add to Home Screen”.':
    'Tocca il pulsante Condividi in Safari, poi “Aggiungi alla schermata Home”.',
  'Room {code}. Share the room': 'Stanza {code}. Condividi la stanza',
  Room: 'Stanza',
  'Limited to {n} people': 'Limitata a {n} persone',
  'Anyone with the link can join': 'Chiunque abbia il link può entrare',
  locked: 'chiusa',
  open: 'aperta',
  'Connection details': 'Dettagli connessione',
  relayed: 'via relay',
  'Sound is paused by the browser': 'Il browser ha messo in pausa l’audio',
  'One tap turns it on.': 'Basta un tocco per riattivarlo.',
  'Turn on sound': 'Attiva l’audio',
  "Can't reach the meeting point": 'Punto d’incontro irraggiungibile',
  'Check the internet connection. Retrying by itself; connected lessons continue.':
    'Controlla la connessione a Internet. Riprova da solo; le lezioni già collegate continuano.',
  '{name} ({role}) is knocking': '{name} ({role}) sta bussando',
  'The room is limited to {n} people.': 'La stanza è limitata a {n} persone.',
  'Let in': 'Fai entrare',
  'Joining {code}…': 'Accesso a {code}…',
  'Finding the others and opening a direct connection.': 'Cerco gli altri e apro una connessione diretta.',
  'A newer version is in use': 'È in uso una versione più recente',
  'The others use a newer Sonora Live. Reload to update, then join again.':
    'Gli altri usano una versione più recente di Sonora Live. Ricarica per aggiornare, poi rientra.',
  Reload: 'Ricarica',
  'This lesson is full': 'Questa lezione è al completo',
  "The room is limited to {n} people. We let them know you're knocking: someone inside can let you in.":
    'La stanza è limitata a {n} persone. Abbiamo avvisato che stai bussando: chi è dentro può farti entrare.',
  'Waiting to be let in…': 'In attesa di entrare…',
  'Start a new room instead': 'Crea invece una nuova stanza',
  You: 'Tu',
  Voice: 'Voce',
  'Lesson controls': 'Comandi della lezione',
  'Mute microphone': 'Disattiva microfono',
  'Unmute microphone': 'Riattiva microfono',
  Mute: 'Muto',
  Unmute: 'Riattiva',
  'Turn camera off': 'Spegni fotocamera',
  'Turn camera on': 'Accendi fotocamera',
  Camera: 'Fotocamera',
  'Sound mode': 'Modalità audio',
  Pure: 'Puro',
  'MIDI instrument': 'Strumento MIDI',
  Stop: 'Ferma',
  Share: 'Condividi',
  Flip: 'Capovolgi',
  React: 'Reagisci',
  'React {emoji}': 'Reagisci {emoji}',
  Chat: 'Chat',
  Settings: 'Impostazioni',
  More: 'Altro',
  'Switch camera': 'Cambia fotocamera',
  Invite: 'Invita',
  Leave: 'Esci',
  'Leave the lesson': 'Esci dalla lezione',
  'Camera and microphone turn off, and your recording is saved.':
    'Fotocamera e microfono si spengono, e la tua registrazione viene salvata.',
  'Camera and microphone turn off.': 'Fotocamera e microfono si spengono.',
  Stay: 'Resta',
  Observer: 'Osservatore',
  Guest: 'Ospite',
  'Someone is knocking': 'Qualcuno sta bussando',
  '{name} ({role}) wants to join your lesson.': '{name} ({role}) vuole entrare nella tua lezione.',
  '{name} joined': '{name} è qui',
  '{name} ({role}) joined the lesson': '{name} ({role}) è nella lezione',
  '{name} joined your lesson': '{name} è nella tua lezione',
  '{name} left': '{name} ha lasciato la stanza',
  'Lost connection to {name}': 'Connessione persa con {name}',
  'They can rejoin with the same link; it reconnects by itself.':
    'Può rientrare con lo stesso link; la connessione si ripristina da sola.',
  '{name} left the lesson': '{name} ha lasciato la lezione',
  'What was written above is not shown to those who join now.':
    'Quello che è stato scritto più in alto non viene mostrato a chi entra adesso.',
  'Connection to {name} was lost': 'La connessione con {name} si è interrotta',
  'Your playing no longer reaches the others as MIDI, so your microphone sends your instrument again.':
    'Quello che suoni non arriva più agli altri in MIDI: il microfono trasmette di nuovo il tuo strumento.',
  '{name} connected': '{name} connesso',
  '{name} disconnected': '{name} disconnesso',
  'It reconnects by itself when it comes back.': 'Si ricollega da solo quando torna disponibile.',
  '{name} connected {device}': '{name} ha collegato {device}',
  '{name} connected an instrument': '{name} ha collegato uno strumento',
  'Their playing now reaches you as MIDI.': 'Ora ciò che suona ti arriva in MIDI.',
  Someone: 'Qualcuno',
  'Room limited to {n} people': 'Stanza limitata a {n} persone',
  'Room unlocked': 'Stanza aperta a tutti',
  'Changed by {name}': 'Modificato da {name}',
  'Sent {file}': 'Ha inviato {file}',
  'File too large': 'File troppo grande',
  'Files up to 50 MB can be shared in the chat.': 'Nella chat puoi condividere file fino a 50 MB.',
  'A folder cannot be shared': 'Non si può condividere una cartella',
  'Open it, and drop the files that are in it.': 'Aprila e trascina qui i file che contiene.',
  'No camera found. You can join with sound only.': 'Nessuna fotocamera trovata. Puoi entrare solo con l’audio.',
  'No microphone found.': 'Nessun microfono trovato.',
  'The camera is used by another app. Close it (Zoom, Teams, another tab), then try again.':
    'La fotocamera è usata da un’altra app. Chiudila (Zoom, Teams, un’altra scheda), poi riprova.',
  'The microphone is used by another app. Close it (Zoom, Teams, another tab), then try again.':
    'Il microfono è usato da un’altra app. Chiudila (Zoom, Teams, un’altra scheda), poi riprova.',
  'Camera and microphone need a secure (https) page.': 'Fotocamera e microfono richiedono una pagina sicura (https).',
  '{browser} cannot use a camera here. Try Chrome, Edge, Safari or Firefox.':
    '{browser} non può usare una fotocamera qui. Prova Chrome, Edge, Safari o Firefox.',
  '{browser} cannot use a microphone here. Try Chrome, Edge, Safari or Firefox.':
    '{browser} non può usare un microfono qui. Prova Chrome, Edge, Safari o Firefox.',
  'The camera could not start.': 'Impossibile avviare la fotocamera.',
  'The microphone could not start.': 'Impossibile avviare il microfono.',
  'Sonora Live on GitHub': 'Sonora Live su GitHub',
  'Install app': 'Installa l’app',
  'Source code on GitHub': 'Codice sorgente su GitHub',
  'Music lessons,': 'Lezioni di musica',
  'face to face': 'faccia a faccia',
  ', from anywhere.': ', ovunque tu sia.',
  "You're invited to a": 'Ti invitano a una',
  lesson: 'lezione',
  'Your instrument, heard as it really sounds. Two-way MIDI between pianos. Direct, private, no account and nothing to install.':
    'Il tuo strumento, ascoltato come suona davvero. MIDI nei due sensi tra pianoforti. Diretto, privato, senza account e niente da installare.',
  'Starting camera…': 'Avvio fotocamera…',
  'Camera is off': 'La fotocamera è spenta',
  'Too loud: lower the microphone level': 'Troppo forte: abbassa il livello del microfono',
  'Microphone level': 'Livello microfono',
  'Too loud': 'Troppo forte',
  Mic: 'Micro',
  'Show my preview unmirrored': 'Mostra la mia anteprima non specchiata',
  'Mirror my preview': 'Specchia la mia anteprima',
  'Mirror my preview (only for you). Turn it off for a camera pointed at the keys or a score.':
    'Anteprima specchiata (solo per te). Disattivala se la fotocamera inquadra la tastiera o uno spartito.',
  Microphone: 'Microfono',
  'Microphone {n}': 'Microfono {n}',
  'Camera {n}': 'Fotocamera {n}',
  'Pure instrument sound': 'Il suono puro dello strumento',
  'Piano-to-piano MIDI': 'MIDI da pianoforte a pianoforte',
  'Game-grade low latency': 'Latenza bassissima, da videogioco',
  'Peer to peer, encrypted': 'Peer-to-peer, crittografato',
  'Join the lesson': 'Entra nella lezione',
  'Your room is ready': 'La tua stanza è pronta',
  'Joining room': 'Stai entrando nella stanza',
  'Room code {code}': 'Codice stanza {code}',
  'Your name': 'Il tuo nome',
  'e.g. Clara': 'es. Clara',
  'Enter the room': 'Entra nella stanza',
  Use: 'Usa',
  'Have a code? Join another room': 'Hai un codice? Entra in un’altra stanza',
  'No account. No server sees your lesson.': 'Nessun account. Nessun server vede la tua lezione.',
  'How it works': 'Come funziona',
  Privacy: 'Privacy',
  'Camera off': 'Fotocamera spenta',
  'Connecting…': 'Connessione…',
  '{name} plays over MIDI': '{name} suona in MIDI',
  'Pure · stereo': 'Puro · stereo',
  'Estimated delay of the sound from {name}': 'Ritardo stimato dell’audio di {name}',
  'second camera': 'seconda fotocamera',
  screen: 'schermo',
  'Microphone off': 'Microfono spento',
  'Reconnecting…': 'Riconnessione…',
  'Connecting to a new participant…': 'Connessione a un nuovo partecipante…',
  'Connecting to {name}…': 'Connessione a {name}…',
  "You're in. Waiting for others…": 'Sei dentro. In attesa degli altri…',
  'Scan to join': 'Inquadra per entrare',
  sent: 'inviato',
  '“{file}” did not reach {names}.': '“{file}” non è arrivato a {names}.',
  'tap to open': 'tocca per aprire',
  incomplete: 'incompleto',
  '{n} person': '{n} persona',
  '{n} people': '{n} persone',
  'Messages and files go straight to the others and disappear when the lesson ends.':
    'Messaggi e file vanno direttamente agli altri e spariscono alla fine della lezione.',
  'Drop sheet music (PDF, images, MusicXML) here to share it.':
    'Trascina qui uno spartito (PDF, immagini, MusicXML) per condividerlo.',
  '{names} is typing': '{names} sta scrivendo',
  '{names} are typing': '{names} stanno scrivendo',
  'Attach a file': 'Allega un file',
  Message: 'Messaggio',
  Emoji: 'Emoji',
  Send: 'Invia',
  'Drop to share with everyone': 'Rilascia per condividere con tutti',
  "Don't see your instrument?": 'Non vedi il tuo strumento?',
  '<b>Bluetooth piano on Windows?</b> Windows usually keeps Bluetooth MIDI instruments away from browsers (its new MIDI system is still rolling out). Install <a>Perfect Bluetooth MIDI for Windows</a> (free): it connects your piano and shows it here like a USB instrument, or use <b>Connect a Bluetooth instrument</b> above, which works without it in Chrome and Edge.':
    '<b>Piano Bluetooth su Windows?</b> Di solito Windows tiene gli strumenti MIDI Bluetooth lontani dai browser (il suo nuovo sistema MIDI è ancora in distribuzione). Installa <a>Perfect Bluetooth MIDI for Windows</a> (gratis): collega il piano e lo mostra qui come uno strumento USB. Oppure usa <b>Collega uno strumento Bluetooth</b> qui sopra, che in Chrome ed Edge funziona anche senza.',
  '<b>Bluetooth piano on Windows?</b> Windows usually keeps Bluetooth MIDI instruments away from browsers (its new MIDI system is still rolling out). Install <a>Perfect Bluetooth MIDI for Windows</a> (free): it connects your piano and shows it here like a USB instrument.':
    '<b>Piano Bluetooth su Windows?</b> Di solito Windows tiene gli strumenti MIDI Bluetooth lontani dai browser (il suo nuovo sistema MIDI è ancora in distribuzione). Installa <a>Perfect Bluetooth MIDI for Windows</a> (gratis): collega il piano e lo mostra qui come uno strumento USB.',
  '<b>USB:</b> plug the cable in, then tap <b>Refresh</b>. Close other music apps first: on Windows an instrument can be used by one app at a time.':
    '<b>USB:</b> collega il cavo, poi tocca <b>Aggiorna</b>. Prima chiudi le altre app musicali: su Windows uno strumento può essere usato da una sola app alla volta.',
  '<b>USB:</b> plug it in and tap <b>Refresh</b>.': '<b>USB:</b> collegalo e tocca <b>Aggiorna</b>.',
  '<b>Bluetooth:</b> use <b>Connect a Bluetooth instrument</b> above, or pair it in Audio MIDI Setup → Window → Show MIDI Studio → Bluetooth.':
    '<b>Bluetooth:</b> usa <b>Collega uno strumento Bluetooth</b> qui sopra, oppure abbinalo in Configurazione MIDI Audio → Finestra → Mostra studio MIDI → Bluetooth.',
  '<b>Bluetooth:</b> pair it in Audio MIDI Setup → Window → Show MIDI Studio → Bluetooth, then tap Refresh.':
    '<b>Bluetooth:</b> abbinalo in Configurazione MIDI Audio → Finestra → Mostra studio MIDI → Bluetooth, poi tocca Aggiorna.',
  'Safari has no MIDI support: open this room in Chrome, Edge or Firefox to use your instrument.':
    'Safari non supporta il MIDI: apri questa stanza in Chrome, Edge o Firefox per usare il tuo strumento.',
  '<b>USB:</b> connect the instrument with a USB OTG adapter (USB-C to USB-B for most pianos), then tap <b>Refresh</b>.':
    '<b>USB:</b> collega lo strumento con un adattatore USB OTG (da USB-C a USB-B per la maggior parte dei pianoforti), poi tocca <b>Aggiorna</b>.',
  '<b>Bluetooth:</b> turn Bluetooth and location on, then use <b>Connect a Bluetooth instrument</b>.':
    '<b>Bluetooth:</b> attiva Bluetooth e localizzazione, poi usa <b>Collega uno strumento Bluetooth</b>.',
  '<b>Bluetooth:</b> pair it with your system (bluetoothctl, BlueZ with MIDI support), or enable Web Bluetooth in Chrome at <code>chrome://flags/#enable-experimental-web-platform-features</code>.':
    '<b>Bluetooth:</b> abbinalo al sistema (bluetoothctl, BlueZ con supporto MIDI), oppure attiva Web Bluetooth in Chrome da <code>chrome://flags/#enable-experimental-web-platform-features</code>.',
  'USB instruments appear when plugged in; Bluetooth ones with <b>Connect a Bluetooth instrument</b>.':
    'Gli strumenti USB compaiono appena li colleghi; quelli Bluetooth con <b>Collega uno strumento Bluetooth</b>.',
  'Still nothing? Turn the instrument off and on, try another cable or port, and check that it is not connected to another device (a phone app, for example).':
    'Ancora niente? Spegni e riaccendi lo strumento, prova un altro cavo o un’altra porta e controlla che non sia collegato a un altro dispositivo (per esempio un’app sul telefono).',
  "iPhone and iPad browsers cannot reach MIDI instruments yet (Apple's WebKit has no Web MIDI), whatever the cable. Two free apps open this same room with MIDI:":
    'I browser di iPhone e iPad non possono ancora usare strumenti MIDI (il WebKit di Apple non ha Web MIDI), con qualunque cavo. Due app gratuite aprono questa stessa stanza con il MIDI:',
  '<a>Web MIDI Browser</a> for USB and Bluetooth instruments;':
    '<a>Web MIDI Browser</a> per strumenti USB e Bluetooth;',
  '<a>Bluefy</a> for Bluetooth instruments.': '<a>Bluefy</a> per strumenti Bluetooth.',
  'Without them, you still see and hear everything the other side plays, on the built-in piano.':
    'Anche senza, vedi e senti tutto quello che suona l’altra parte, sul pianoforte integrato.',
  'Play together with MIDI': 'Suonate insieme in MIDI',
  "Connect your digital piano: what you play sounds on the other side's instrument (or the built-in piano), and theirs on yours, at full quality and without going through the microphone.":
    'Collega il tuo pianoforte digitale: ciò che suoni esce dallo strumento dell’altra parte (o dal pianoforte integrato) e il loro dal tuo, in piena qualità e senza passare dal microfono.',
  '{browser} cannot connect to MIDI instruments. Open this room in Chrome, Edge or Firefox to use yours. You still hear and see what the others play.':
    '{browser} non può collegarsi agli strumenti MIDI. Apri questa stanza in Chrome, Edge o Firefox per usare il tuo. Vedi e senti comunque ciò che suonano gli altri.',
  'Your instrument': 'Il tuo strumento',
  'Firefox is looking for your instrument, for up to 15 seconds. If it asks, allow it.':
    'Firefox sta cercando il tuo strumento, per 15 secondi al massimo. Se lo chiede, consentilo.',
  "Allow MIDI access in the browser's prompt…": 'Consenti l’accesso MIDI nella richiesta del browser…',
  '{browser} cannot connect to MIDI instruments. Open this room in Chrome to use yours. You still hear and see what the others play.':
    '{browser} non può collegarsi agli strumenti MIDI. Apri questa stanza in Chrome per usare il tuo. Vedi e senti comunque ciò che suonano gli altri.',
  'Firefox found no instrument, or was not allowed to use it. Connect your instrument and switch it on, restart Firefox, open this room again and accept the add-on Firefox offers: this is how it allows MIDI.':
    'Firefox non ha trovato nessuno strumento, o non poteva usarlo. Collega il tuo strumento e accendilo, riavvia Firefox, apri di nuovo questa stanza e accetta il componente aggiuntivo che Firefox propone: è così che consente il MIDI.',
  'MIDI access was blocked. Allow it from the icon in the address bar (site settings → MIDI devices), then tap Refresh.':
    'L’accesso MIDI è stato bloccato. Consentilo dall’icona nella barra degli indirizzi (impostazioni sito → dispositivi MIDI), poi tocca Aggiorna.',
  'MIDI access was blocked. Open this page in {browser} itself, allow it there from the icon in the address bar (site settings → MIDI devices), then come back and tap Refresh.':
    'L’accesso MIDI è stato bloccato. Apri questa pagina proprio in {browser}, consentilo lì dall’icona nella barra degli indirizzi (impostazioni sito → dispositivi MIDI), poi torna qui e tocca Aggiorna.',
  'MIDI instruments': 'Strumenti MIDI',
  'Connected · receiving notes': 'Collegato · riceve note',
  'Connected · play a few notes to check': 'Collegato · suona qualche nota per provare',
  'Selected · not connected': 'Selezionato · non collegato',
  'plays & sounds': 'invia e suona',
  plays: 'invia note',
  sounds: 'suona note',
  'MIDI port': 'Porta MIDI',
  'No instrument found yet. Plug it in (or turn it on), then tap Refresh.':
    'Ancora nessuno strumento trovato. Collegalo (o accendilo), poi tocca Aggiorna.',
  'Connect a Bluetooth instrument': 'Collega uno strumento Bluetooth',
  Refresh: 'Aggiorna',
  "The others' playing sounds on": 'Gli altri suonano su',
  "Where the others' notes sound": 'Dove suonano le note degli altri',
  'My instrument': 'Il mio strumento',
  'Built-in piano': 'Pianoforte integrato',
  Off: 'Spento',
  'Test: play C–E–G on my instrument': 'Prova: suona do–mi–sol sul mio strumento',
  'MIDI channel': 'Canale MIDI',
  'Channel: as played': 'Canale: come suonato',
  'Channel {n}': 'Canale {n}',
  'No instrument output connected: the built-in piano plays meanwhile.':
    'Nessuna uscita verso uno strumento: nel frattempo suona il pianoforte integrato.',
  'Piano volume': 'Volume pianoforte',
  'Built-in piano volume': 'Volume pianoforte integrato',
  'Loading the concert grand · {pct}%': 'Caricamento del gran coda da concerto · {pct}%',
  'A Steinway concert grand, four velocity layers, real dampers and pedals. Plays through your speakers or headphones.':
    'Un gran coda Steinway da concerto, quattro livelli di dinamica, smorzatori e pedali veri. Suona dai tuoi altoparlanti o dalle cuffie.',
  Options: 'Opzioni',
  'Send my playing to the others': 'Invia agli altri ciò che suono',
  'Your notes and pedals reach their instrument or built-in piano.':
    'Le tue note e i tuoi pedali arrivano al loro strumento o pianoforte integrato.',
  'When an instrument is connected.': 'Quando c’è uno strumento collegato.',
  'Show the piano keys': 'Mostra la tastiera',
  "Everyone's notes light up, yours in gold; click or touch to play.":
    'Le note di tutti si illuminano, le tue in oro; clicca o tocca per suonare.',
  'Concert hall reverb': 'Riverbero da sala da concerto',
  'A touch of room around the built-in piano.': 'Un po’ di ambiente intorno al pianoforte integrato.',
  'In this lesson': 'In questa lezione',
  'Plays {device} over MIDI': 'Suona {device} in MIDI',
  'Plays an instrument over MIDI': 'Suona uno strumento in MIDI',
  '{device} connected, not sending': '{device} collegato, non invia',
  'No MIDI instrument': 'Nessuno strumento MIDI',
  'hears your MIDI': 'sente il tuo MIDI',
  'MIDI sound off': 'audio MIDI spento',
  'This room': 'Questa stanza',
  'Limit to {n} people': 'Limita a {n} persone',
  'Others have to knock; someone inside can let them in. Change the size from the lock in the top bar.':
    'Gli altri devono bussare; chi è dentro può farli entrare. Cambia la capienza dal lucchetto nella barra in alto.',
  Notifications: 'Notifiche',
  'Notify me when someone joins': 'Avvisami quando entra qualcuno',
  'A system notification when this tab is in the background, plus a chime.':
    'Una notifica di sistema quando questa scheda è in secondo piano, più un suono.',
  'A chime still plays.': 'Il suono si sente comunque.',
  'Not available in this browser (on iPhone and iPad: install the app first). A chime still plays.':
    'Non disponibili in questo browser (su iPhone e iPad: prima installa l’app). Il suono si sente comunque.',
  'Your browser asks for permission first. Without it, a chime still plays.':
    'Il browser chiede prima il permesso. Senza, il suono si sente comunque.',
  'Allow notifications': 'Consenti notifiche',
  Sound: 'Audio',
  Video: 'Video',
  General: 'Generali',
  Standard: 'Standard',
  High: 'Alta',
  Studio: 'Studio',
  '96 kbps · slow or mobile connections': '96 kbps · connessioni lente o mobili',
  '192 kbps stereo · recommended': '192 kbps stereo · consigliata',
  '320 kbps stereo · broadcast quality': '320 kbps stereo · qualità broadcast',
  'Data saver · 360p': 'Risparmio dati · 360p',
  'HD · 720p': 'HD · 720p',
  'Full HD · 1080p': 'Full HD · 1080p',
  Auto: 'Auto',
  'No noise suppression, no automatic volume, stereo when your microphone has it: every sustain, pedal and pianissimo arrives as played.':
    'Niente riduzione del rumore, niente volume automatico, stereo se il microfono lo permette: ogni nota tenuta, pedale e pianissimo arriva come l’hai suonato.',
  "The browser's speech processing: removes background noise and echo, and part of the music with it.":
    'L’elaborazione vocale del browser: toglie il rumore di fondo e l’eco, e con loro anche parte della musica.',
  'Echo cancelling': 'Cancellazione dell’eco',
  '{name} turned on music-safe echo cancelling on your microphone':
    '{name} ha attivato sul tuo microfono la cancellazione dell’eco adatta alla musica',
  '{name} turned off music-safe echo cancelling on your microphone':
    '{name} ha disattivato sul tuo microfono la cancellazione dell’eco adatta alla musica',
  '{name} turned on the automatic level of your microphone':
    '{name} ha attivato il livello automatico del tuo microfono',
  '{name} turned off the automatic level of your microphone':
    '{name} ha disattivato il livello automatico del tuo microfono',
  '{name} turned off the others’ MIDI notes on your side': '{name} ha spento da te le note MIDI degli altri',
  '{name} chose where the others’ MIDI notes sound on your side':
    '{name} ha scelto dove suonano da te le note MIDI degli altri',
  '{name} turned on the others’ MIDI notes on your side': '{name} ha acceso da te le note MIDI degli altri',
  '{name} turned on sending your MIDI': '{name} ha attivato l’invio del tuo MIDI',
  '{name} turned off sending your MIDI': '{name} ha disattivato l’invio del tuo MIDI',
  'You can change it back in the Sound tab.': 'Puoi ripristinarlo nella scheda Audio.',
  muted: 'muto',
  headphones: 'cuffie',
  'While the piano plays through MIDI, the microphone is set for talking (the piano is not heard twice). Turn off to also sing or play another instrument: long notes would fade.':
    'Mentre il pianoforte passa in MIDI, il microfono è regolato per parlare (il piano non si sente due volte). Disattiva per cantare o suonare anche un altro strumento: le note lunghe si spegnerebbero.',
  'Music-safe': 'Adatta alla musica',
  'Brings a quiet microphone up slowly, from the loudest moments, and keeps a forte from clipping: a crescendo stays a crescendo.':
    'Alza piano piano un microfono debole, in base ai momenti più forti, e non fa distorcere un forte: un crescendo resta un crescendo.',
  'Send MIDI': 'Invia MIDI',
  'Notes and pedals played on the instrument reach the others.':
    'Le note e i pedali suonati sullo strumento arrivano agli altri.',
  'Where the others’ MIDI notes sound on this side: Auto (the instrument if one can play them, else the built-in piano), the built-in piano, the instrument, or not at all (then only what the microphone carries is heard).':
    'Dove suonano qui le note MIDI degli altri: Auto (lo strumento se può suonarle, altrimenti il pianoforte integrato), il pianoforte integrato, lo strumento o da nessuna parte (allora si sente solo ciò che passa dal microfono).',
  Piano: 'Piano',
  'The built-in piano': 'Il pianoforte integrato',
  'Instr.': 'Strum.',
  'The instrument connected here': 'Lo strumento collegato qui',
  'Clean noise (for me)': 'Pulisci rumore (per me)',
  'Takes the steady background noise (hiss, a fan) out of what you hear from them, for you only. Adds about 30 ms.':
    'Toglie il rumore di fondo costante (fruscio, una ventola) da ciò che senti di questa persona, solo per te. Aggiunge circa 30 ms.',
  'Their sound: when it leaves their side, then your buffer; their MIDI waits that long when in time.':
    'Il suo audio: quando parte dal suo lato, poi il tuo buffer; il suo MIDI aspetta altrettanto quando è a tempo.',
  'Changes to someone else’s settings are made on their device, and they are told.':
    'Le modifiche alle impostazioni di un altro avvengono sul suo dispositivo, e riceve un avviso.',
  'Automatic level': 'Livello automatico',
  'Brings a quiet microphone up slowly, from your loudest moments, and keeps a forte from clipping: a crescendo stays a crescendo.':
    'Alza piano piano un microfono debole, in base ai tuoi momenti più forti, e non fa distorcere un forte: un crescendo resta un crescendo.',
  'Now: {db} dB.': 'Ora: {db} dB.',
  'Your microphone exactly as it comes: set its level in your system’s sound settings.':
    'Il microfono così com’è: regola il livello nelle impostazioni audio del sistema.',
  'The sound of your speakers is taken out of your microphone: the others never hear themselves.':
    'L’audio degli altoparlanti viene tolto dal microfono: gli altri non sentono mai sé stessi.',
  'the browser’s': 'quella del browser',
  'Microphone: voice only': 'Microfono: solo voce',
  'Microphone: instrument and voice': 'Microfono: strumento e voce',
  'Your piano now reaches the others as MIDI, so your microphone is set for talking. If you also sing or play another instrument, long notes would fade.':
    'Ora il tuo pianoforte arriva agli altri in MIDI, quindi il microfono è regolato per parlare. Se canti o suoni anche un altro strumento, le note lunghe si spegnerebbero.',
  '{name} set your microphone to voice only': '{name} ha impostato il tuo microfono su solo voce',
  '{name} set your microphone to voice only while your piano plays through MIDI':
    '{name} ha impostato il tuo microfono su solo voce mentre il tuo pianoforte suona in MIDI',
  '{name} set your microphone to instrument and voice': '{name} ha impostato il tuo microfono su strumento e voce',
  '{name} turned off echo cancelling on your microphone':
    '{name} ha disattivato la cancellazione dell’eco sul tuo microfono',
  '{name} set echo cancelling on your microphone to automatic':
    '{name} ha messo in automatico la cancellazione dell’eco del tuo microfono',
  '{name} turned on echo cancelling on your microphone':
    '{name} ha attivato la cancellazione dell’eco sul tuo microfono',
  'Voice only on my microphone while I play through MIDI': 'Solo voce sul microfono mentre suono in MIDI',
  'Sound from {name}': 'Audio di {name}',
  'You hear it, so you can tell what it needs. Changes to their microphone are made on their device, and they are told.':
    'Lo senti tu, quindi sai cosa serve. Le modifiche al suo microfono avvengono sul suo dispositivo, e riceve un avviso.',
  'Their microphone': 'Il suo microfono',
  'Instrument and voice': 'Strumento e voce',
  'Voice only': 'Solo voce',
  'Voice only while their piano plays through MIDI': 'Solo voce mentre il suo pianoforte suona in MIDI',
  'Now: their piano reaches you as MIDI, and their microphone is set for talking. Turn off if they also sing or play another instrument: long notes fade.':
    'Ora: il suo pianoforte ti arriva in MIDI e il suo microfono è regolato per parlare. Disattiva se canta o suona anche un altro strumento: le note lunghe si spengono.',
  'Now: their piano reaches you as MIDI and through their microphone.':
    'Ora: il suo pianoforte ti arriva in MIDI e dal suo microfono.',
  'Their piano does not play through MIDI now.': 'Ora il suo pianoforte non suona in MIDI.',
  'Echo cancelling on their side': 'Cancellazione dell’eco dal suo lato',
  'Now: on. You do not hear yourself back from their speakers.':
    'Ora: attiva. Non ti senti tornare dai suoi altoparlanti.',
  'Now: off, they wear headphones.': 'Ora: disattivata, ha le cuffie.',
  'Now: off. If you hear yourself back, turn it on.': 'Ora: disattivata. Se ti senti tornare indietro, attivala.',
  'For what you hear only: hiss, a fan, air conditioning are taken out; their instrument and voice stay as they are. Adds about 30 ms.':
    'Solo per ciò che senti tu: fruscio, ventola e aria condizionata vengono tolti; il suo strumento e la sua voce restano come sono. Aggiunge circa 30 ms.',
  'As an observer, you can only change what you hear.': 'Come osservatore puoi cambiare solo ciò che senti.',
  '{name} uses an older version: reload it to change their microphone from here.':
    '{name} usa una versione precedente: deve ricaricare la pagina perché tu possa cambiare il suo microfono da qui.',
  'voice only': 'solo voce',
  'Your microphone': 'Il tuo microfono',
  'What the others hear from you. They can change it too, since they hear it.':
    'Ciò che gli altri sentono di te. Possono cambiarlo anche loro, visto che sono loro a sentirlo.',
  'Voice only while my piano plays through MIDI': 'Solo voce mentre il mio pianoforte suona in MIDI',
  'Now: your piano reaches the others as MIDI, so your microphone is set for talking. Turn off if you also sing or play another instrument (long notes fade), or to send your piano’s sound through the microphone too.':
    'Ora: il tuo pianoforte arriva agli altri in MIDI, quindi il microfono è regolato per parlare. Disattiva se canti o suoni anche un altro strumento (le note lunghe si spengono), o per inviare anche il suono del piano dal microfono.',
  'Now: your piano reaches the others as MIDI and through your microphone.':
    'Ora: il tuo pianoforte arriva agli altri in MIDI e dal tuo microfono.',
  'When your piano reaches the others as MIDI, your microphone is set for talking. Turn off if you also sing or play another instrument (long notes would fade), or to send your piano’s sound through the microphone too.':
    'Quando il tuo pianoforte arriva agli altri in MIDI, il microfono è regolato per parlare. Disattiva se canti o suoni anche un altro strumento (le note lunghe si spegnerebbero), o per inviare anche il suono del piano dal microfono.',
  'Background noise': 'Rumore di fondo',
  'Whoever hears it removes it: tap the sound label on someone’s picture to clean the steady noise (hiss, a fan) from what you hear from them.':
    'Lo toglie chi lo sente: tocca l’etichetta audio sull’immagine di qualcuno per pulire il rumore costante (fruscio, una ventola) da ciò che senti di quella persona.',
  'Noise reduction (what you hear)': 'Riduzione rumore (ciò che senti)',
  'Sound from {name}: what you hear, and how to clean it': 'Audio di {name}: cosa senti e come pulirlo',
  'Echo cancelled': 'Eco cancellata',
  off: 'disattivato',
  on: 'attivato',
  'Browser processing': 'Elaborazione del browser',
  echo: 'eco',
  noise: 'rumore',
  volume: 'volume',
  'not available in this browser': 'non disponibile in questo browser',
  running: 'in funzione',
  '{db} dB removed': '{db} dB tolti',
  Output: 'Uscita',
  'Sound check': 'Prova audio',
  'Report copied': 'Rapporto copiato',
  'Copy report': 'Copia rapporto',
  On: 'Attiva',
  'Off (headphones)': 'Disattivata (cuffie)',
  'Echo cancelling is off: wear headphones, or the others will hear themselves.':
    'La cancellazione dell’eco è disattivata: usa le cuffie, o gli altri sentiranno sé stessi.',
  Quality: 'Qualità',
  'Audio quality': 'Qualità audio',
  '{quality}. Opus codec, 10 ms frames, no silence suppression.':
    '{quality}. Codec Opus, frame da 10 ms, senza soppressione dei silenzi.',
  'Stereo input': 'Ingresso stereo',
  'Mono input': 'Ingresso mono',
  "Your microphone is overloaded (it clips on loud passages). Lower its input level in your system's sound settings, or move it a little further from the instrument.":
    'Il microfono è sovraccarico (distorce nei passaggi forti). Abbassa il livello d’ingresso nelle impostazioni audio del sistema, o allontanalo un po’ dallo strumento.',
  'Speakers or headphones': 'Altoparlanti o cuffie',
  Speakers: 'Altoparlanti',
  'Output {n}': 'Uscita {n}',
  Test: 'Prova',
  'Join and message sounds': 'Suoni di ingresso e messaggi',
  'A soft chime when someone joins, leaves or writes.': 'Un suono leggero quando qualcuno entra, esce o scrive.',
  'Video quality': 'Qualità video',
  '{quality}. Smooth motion is kept first, so hands stay fluid.':
    '{quality}. La priorità va alla fluidità, così le mani restano fluide.',
  'Second camera': 'Seconda fotocamera',
  'Stop second camera': 'Ferma seconda fotocamera',
  Add: 'Aggiungi',
  'Only for you: the others always see the real image.': 'Solo per te: gli altri vedono sempre l’immagine reale.',
  'Otherwise it starts as you left it.': 'Altrimenti parte come l’hai lasciata.',
  'Start with the camera off': 'Entra con la fotocamera spenta',
  'Meeting point': 'Punto d’incontro',
  '{up}/{total} rendezvous servers reachable. They only pass the encrypted handshake, nothing of the lesson itself.':
    '{up}/{total} server di incontro raggiungibili. Passano solo l’handshake crittografato, niente della lezione vera e propria.',
  'Connection details appear here once someone joins.':
    'I dettagli della connessione compaiono qui appena entra qualcuno.',
  'Measuring…': 'Misurazione…',
  Path: 'Percorso',
  'Network round trip': 'Andata e ritorno di rete',
  'Their sound reaches you in (est.)': 'Il suo audio ti arriva in (stima)',
  'Jitter buffer': 'Jitter buffer',
  'Audio in / out': 'Audio in entrata / uscita',
  'Audio codec': 'Codec audio',
  stereo: 'stereo',
  mono: 'mono',
  '{n} ms frames': 'frame da {n} ms',
  'Audio packet loss': 'Pacchetti audio persi',
  'Video in': 'Video in entrata',
  'Video out': 'Video in uscita',
  'Strict network? Add a TURN relay': 'Rete restrittiva? Aggiungi un relay TURN',
  'Most connections are direct. A few networks (some offices, schools, mobile carriers) block that; a TURN relay gets through. This site already has one configured; you can add your own.':
    'Quasi tutte le connessioni sono dirette. Alcune reti (certi uffici, scuole, operatori mobili) le bloccano; un relay TURN riesce a passare. Questo sito ne ha già uno configurato; puoi aggiungere il tuo.',
  'Most connections are direct. A few networks (some offices, schools, mobile carriers) block that; a TURN relay gets through. You can use your own, for example a free Metered account or your own coturn server.':
    'Quasi tutte le connessioni sono dirette. Alcune reti (certi uffici, scuole, operatori mobili) le bloccano; un relay TURN riesce a passare. Puoi usarne uno tuo, per esempio un account Metered gratuito o un tuo server coturn.',
  Username: 'Nome utente',
  'TURN addresses': 'Indirizzi TURN',
  'TURN username': 'Nome utente TURN',
  Credential: 'Password',
  'TURN credential': 'Password TURN',
  'Save (used for new connections)': 'Salva (vale per le nuove connessioni)',
  Language: 'Lingua',
  Automatic: 'Automatica',
  'Following this browser: {language}.': 'Come il browser: {language}.',
  'Remote music lessons that sound like the room. Peer-to-peer video, pure instrument sound and two-way MIDI, in the browser. Free and open source (MIT).':
    'Lezioni di musica a distanza che suonano come dal vivo. Video peer-to-peer, suono puro dello strumento e MIDI nei due sensi, nel browser. Gratuito e open source (MIT).',
  'Version {version}': 'Versione {version}',
  'Source on GitHub': 'Codice sorgente su GitHub',
  'No account. Audio, video, chat, files and MIDI travel directly between the browsers, encrypted (DTLS-SRTP); where a network allows no direct path, through a relay that cannot read them. The short handshake that lets you find each other passes through public rendezvous servers, encrypted with a key made from the room code. Recordings, your library and your preferences stay on this device, and everyone in the lesson is told while someone records.':
    'Nessun account. Audio, video, chat, file e MIDI viaggiano direttamente tra i browser, crittografati (DTLS-SRTP); dove una rete non permette un percorso diretto, passano da un relay che non può leggerli. Il breve handshake che vi fa trovare passa da server di incontro pubblici, crittografato con una chiave ricavata dal codice della stanza. Le registrazioni, la tua libreria e le tue preferenze restano su questo dispositivo, e tutti vengono avvisati quando qualcuno registra la lezione.',
  Credits: 'Crediti',
  'Built-in piano: the Splendid Grand Piano (Steinway, public domain samples by Akai, remastered by the SFZ Instruments project) · Fonts: Instrument Serif and Instrument Sans (SIL Open Font License) · Emoji picker: emoji-picker-element · Icons: Lucide':
    'Pianoforte integrato: lo Splendid Grand Piano (Steinway, campioni di pubblico dominio di Akai, rimasterizzati dal progetto SFZ Instruments) · Font: Instrument Serif e Instrument Sans (SIL Open Font License) · Selettore emoji: emoji-picker-element · Icone: Lucide',
  'all credits': 'tutti i crediti',
  'limited by the processor': 'limitata dal processore',
  'limited by the network': 'limitata dalla rete',
  'limited ({reason})': 'limitata ({reason})',
  'this browser': 'questo browser',
  'Piano keyboard': 'Tastiera di pianoforte',
  'Your sustain pedal': 'Il tuo pedale di risonanza',
  Pedal: 'Pedale',
  'Their sustain pedal': 'Il suo pedale di risonanza',
  'Their pedal': 'Il suo pedale',
  'Loading the grand piano · {pct}%': 'Caricamento del pianoforte a coda · {pct}%',
  'Computer keys on · {note}': 'Tasti del computer attivi · {note}',
  'Play with computer keys': 'Suona con i tasti del computer',
  'Hide keyboard': 'Nascondi tastiera',
  'No direct connection to {name} yet': 'Ancora nessuna connessione diretta con {name}',
  'No direct connection yet': 'Ancora nessuna connessione diretta',
  "Your two networks don't let the devices reach each other directly. This happens with some mobile networks, guest Wi-Fi, and company or school networks.":
    'Le vostre due reti non permettono ai dispositivi di raggiungersi direttamente. Succede con alcune reti mobili, Wi-Fi per ospiti e reti aziendali o scolastiche.',
  'Put both devices on the same Wi-Fi (not a guest network).':
    'Metti entrambi i dispositivi sulla stessa rete Wi-Fi (non una rete ospiti).',
  "Or share a phone's connection (hotspot) with the other device.":
    'Oppure condividi la connessione di un telefono (hotspot) con l’altro dispositivo.',
  'Still trying, by itself.': 'Continuo a provare da solo.',
  'Your camera sends a black picture: is its cover closed, or is it switched off by a key on the keyboard?':
    'La fotocamera invia un’immagine nera: il copriobiettivo è chiuso, o è disattivata da un tasto della tastiera?',
  'This browser cannot connect you with anyone: WebRTC is switched off in it, perhaps by an extension. Allow it for this page, or use another browser.':
    'Questo browser non può collegarti con nessuno: WebRTC è disattivato, forse da un’estensione. Consentilo per questa pagina o usa un altro browser.',
  'No picture from your camera: another app may be using it, or it is switched off by a key on the keyboard.':
    'Nessuna immagine dalla fotocamera: forse la sta usando un’altra app, o è disattivata da un tasto della tastiera.',
  "Allow the camera and microphone in your browser's request.":
    'Consenti fotocamera e microfono nella richiesta del browser.',
  'This page is open inside another app, which does not let it use the camera. Open it in {browser} instead: from the menu of this window, or with the link.':
    'Questa pagina è aperta dentro un’altra app, che non le lascia usare la fotocamera. Aprila invece in {browser}: dal menu di questa finestra, o con il link.',
  'This page is open inside another app, which does not let it use the microphone. Open it in {browser} instead: from the menu of this window, or with the link.':
    'Questa pagina è aperta dentro un’altra app, che non le lascia usare il microfono. Aprila invece in {browser}: dal menu di questa finestra, o con il link.',
  "Allow the camera and microphone in your browser's request, at the top of the window.":
    'Consenti fotocamera e microfono nella richiesta del browser, in cima alla finestra.',
  "Camera blocked. Allow it from the icon in {browser}'s address bar: it starts at once.":
    'Fotocamera bloccata. Consentila dall’icona nella barra degli indirizzi di {browser}: parte subito.',
  'Camera blocked. Open this page in {browser} itself, allow it there from the icon in the address bar, then come back: it starts at once.':
    'Fotocamera bloccata. Apri questa pagina proprio in {browser}, consentila lì dall’icona nella barra degli indirizzi, poi torna qui: parte subito.',
  'Camera blocked. Try again, and allow it when you are asked.':
    'Fotocamera bloccata. Riprova e consentila quando ti viene chiesto.',
  "Microphone blocked. Allow it from the icon in {browser}'s address bar: it starts at once.":
    'Microfono bloccato. Consentilo dall’icona nella barra degli indirizzi di {browser}: parte subito.',
  'Microphone blocked. Open this page in {browser} itself, allow it there from the icon in the address bar, then come back: it starts at once.':
    'Microfono bloccato. Apri questa pagina proprio in {browser}, consentilo lì dall’icona nella barra degli indirizzi, poi torna qui: parte subito.',
  'Microphone blocked. Try again, and allow it when you are asked.':
    'Microfono bloccato. Riprova e consentilo quando ti viene chiesto.',
  'This device does not let {browser} use the camera. Allow it in its settings, under Privacy & security → Camera, then come back here.':
    'Questo dispositivo non lascia usare la fotocamera a {browser}. Consentilo nelle sue impostazioni, in Privacy e sicurezza → Fotocamera, poi torna qui.',
  'This device does not let {browser} use the microphone. Allow it in its settings, under Privacy & security → Microphone, then come back here.':
    'Questo dispositivo non lascia usare il microfono a {browser}. Consentilo nelle sue impostazioni, in Privacy e sicurezza → Microfono, poi torna qui.',
  'Try again': 'Riprova',
  'Start again': 'Riavvia',
  'Send the link (or the code) to the other person.': 'Manda il link (o il codice) all’altra persona.',
  'Your camera shows a still image, not you: Windows is blocking it. Check Settings → Privacy & security → Camera, the camera key or cover, and close other apps using it (Teams, Zoom). Then turn the camera off and on below.':
    'La fotocamera mostra un’immagine fissa, non te: Windows la sta bloccando. Controlla Impostazioni → Privacy e sicurezza → Fotocamera, il tasto o il copriobiettivo della fotocamera, e chiudi le altre app che la usano (Teams, Zoom). Poi spegni e riaccendi la fotocamera qui sotto.',
  'Your camera shows a still image, not you: it may be blocked by the system or used by another app. Close other apps using it, then turn the camera off and on below.':
    'La fotocamera mostra un’immagine fissa, non te: forse è bloccata dal sistema o usata da un’altra app. Chiudi le altre app che la usano, poi spegni e riaccendi la fotocamera qui sotto.',
  'Direct, same local network': 'Diretto, stessa rete locale',
  'Direct, across the internet': 'Diretto, via Internet',
  'Through a relay server (no direct path)': 'Tramite un server relay (nessun percorso diretto)',
  relay: 'relay',
  'Remove steady background noise': 'Togli il rumore di fondo costante',
  Musician: 'Musicista',
  'Scan with a phone or tablet to join this room.':
    'Inquadra con un telefono o un tablet per entrare in questa stanza.',
  'Enter your name and enter the room.': 'Scrivi il tuo nome ed entra nella stanza.',
  'They open it, and you see and hear each other.': 'La apre, e vi vedete e sentite.',
  'You are joining to watch and listen, for example as a parent or a guest.':
    'Entri per guardare e ascoltare, per esempio come genitore o ospite.',
  'Join as a musician instead': 'Entra invece come musicista',
  'They open the link, or type the code on Sonora Live, and appear here.':
    'Basta aprire il link, o scrivere il codice su Sonora Live, per comparire qui.',
  'To watch: a parent, a guest': 'Per guardare: un genitore, un ospite',
  'With this link they watch and listen, without being asked to play.':
    'Con questo link si guarda e si ascolta, senza dover suonare.',
  '(To film the keys with a phone: “A phone as a camera”, in Settings, under Video.)':
    '(Per riprendere la tastiera con un telefono: “Un telefono come videocamera”, in “Impostazioni”, sotto “Video”.)',
  'Copy the link to watch': 'Copia il link per guardare',
  'Waiting for the musicians': 'In attesa dei musicisti',
  'Invite your student or your teacher': 'Invita il tuo allievo o il tuo insegnante',
  'Nobody else is here yet': 'Non c’è ancora nessun altro',
  'If they are waiting as well, compare this code with theirs: another code is another room. Then ask for their link.':
    'Se anche gli altri stanno aspettando, confronta questo codice con il loro: un altro codice è un’altra stanza. In quel caso chiedi il loro link.',
  'An older link may lead to another room.': 'Un link precedente può portare a un’altra stanza.',
  'Send the link or the code. They open it and appear here.':
    'Manda il link o il codice: basta aprirlo per comparire qui.',
  "You'll hear a chime.": 'Sentirai un suono.',
  'Backing tracks can be up to 100 MB.': 'Le basi musicali possono arrivare a 100 MB.',
  'Not an audio file': 'Non è un file audio',
  'Choose an MP3, WAV, FLAC, M4A or OGG file.': 'Scegli un file MP3, WAV, FLAC, M4A o OGG.',
  '{name} removed the backing track': '{name} ha tolto la base musicale',
  '{name} shared a backing track: {file}': '{name} ha condiviso una base musicale: {file}',
  'Backing track from {name}': 'Base musicale di {name}',
  '{file} plays here in time with the lesson. Set your own volume in the player.':
    '{file} suona qui a tempo con la lezione. Regola il tuo volume nel lettore.',
  'This browser cannot play {file}': 'Questo browser non può riprodurre {file}',
  'Try an MP3 or WAV file.': 'Prova con un file MP3 o WAV.',
  Me: 'Io',
  'Backing track': 'Base musicale',
  'Receiving {file} · {pct}%': 'Ricezione di {file} · {pct}%',
  'Waiting for the track…': 'In attesa della traccia…',
  'Waiting for the score…': 'In attesa dello spartito…',
  'No backing track. Load an audio file: it plays for everyone, in time.':
    'Nessuna base musicale. Carica un file audio: suona per tutti, a tempo.',
  'No backing track.': 'Nessuna base musicale.',
  Change: 'Cambia',
  'Load a track': 'Carica una traccia',
  'Remove the track for everyone': 'Togli la traccia per tutti',
  'Hide the player': 'Nascondi il lettore',
  'Back to the start': 'Torna all’inizio',
  Pause: 'Pausa',
  Play: 'Riproduci',
  Position: 'Posizione',
  'Speed (the pitch stays)': 'Velocità (l’intonazione resta)',
  Speed: 'Velocità',
  Slower: 'Più lento',
  Faster: 'Più veloce',
  'Key (the speed stays)': 'Tonalità (la velocità resta)',
  Key: 'Tonalità',
  'A semitone lower': 'Un semitono sotto',
  'A semitone higher': 'Un semitono sopra',
  'Repeat a passage: set its start and end while it plays, or from the position':
    'Ripeti un passaggio: imposta inizio e fine mentre suona, o dalla posizione',
  'The passage starts here': 'Il passaggio inizia qui',
  'The passage ends here': 'Il passaggio finisce qui',
  'No repeat': 'Non ripetere',
  'Who plays or sings along hears the track on time; the others hear it a little later, in time with them. Choose them here; otherwise it is whoever presses Play.':
    'Chi suona o canta sopra la traccia la sente a tempo; gli altri la sentono un po’ dopo, a tempo con quella persona. Scegli qui chi è; altrimenti è chi preme Riproduci.',
  'In time with': 'A tempo con',
  'Someone who left': 'Qualcuno che è uscito',
  '+{ms} ms here': '+{ms} ms qui',
  'My volume': 'Il mio volume',
  'Backing track volume, on this device only': 'Volume della base musicale, solo su questo dispositivo',
  'Best with headphones: the track then never reaches your microphone.':
    'Meglio con le cuffie: così la traccia non arriva mai al microfono.',
  Track: 'Traccia',
  'Listening on': 'Ascolto con',
  Headphones: 'Cuffie',
  'Now: <b>headphones</b> ({name}). Nothing reaches your microphone, so nothing is taken out.':
    'Ora: <b>cuffie</b> ({name}). Al microfono non arriva niente, quindi non si toglie niente.',
  'Now: <b>speakers</b>. Choose Headphones if you wear some: then nothing is processed.':
    'Ora: <b>altoparlanti</b>. Scegli Cuffie se le hai: allora non viene elaborato niente.',
  'Nothing is taken out of your microphone: only with headphones, or the others hear themselves and it can howl.':
    'Dal microfono non si toglie niente: solo con le cuffie, altrimenti gli altri sentono sé stessi e può fischiare.',
  'Echo cancelling on speakers': 'Cancellazione dell’eco con altoparlanti',
  'Music-safe: your playing is never turned down while the others play, but a little echo may remain, especially on phone or laptop speakers. It learns your room in the first seconds the others play.':
    'Adatta alla musica: il tuo suono non viene mai abbassato mentre gli altri suonano, ma può restare un po’ d’eco, soprattutto con gli altoparlanti di telefoni o portatili. Impara la tua stanza nei primi secondi in cui suonano gli altri.',
  'Standard: the browser’s echo cancelling. It removes echo reliably, but turns your playing down a little while the others play. Try Music-safe if your sustained notes sound cut for the others.':
    'Standard: la cancellazione dell’eco del browser. Toglie l’eco in modo affidabile, ma abbassa un po’ il tuo suono mentre gli altri suonano. Prova Adatta alla musica se agli altri le tue note tenute arrivano tagliate.',
  'Either way, a backing track playing here is always taken out of your microphone.':
    'In entrambi i casi, una base musicale che suona qui viene sempre tolta dal microfono.',
  'Voice only always uses the browser’s echo cancelling.':
    'Solo voce usa sempre la cancellazione dell’eco del browser.',
  'Others’ notes wait for their sound': 'Le note degli altri aspettano il loro audio',
  'MIDI notes travel faster than the sound of a microphone. On: the others’ notes are held back until their microphone sound arrives, so their piano, their voice and their instrument are heard together. Off: their notes play the moment they arrive, a little before the rest of their sound.':
    'Le note MIDI viaggiano più veloci dell’audio di un microfono. Attivo: le note degli altri vengono trattenute finché non arriva l’audio del loro microfono, così piano, voce e strumento si sentono insieme. Disattivo: le note suonano appena arrivano, un po’ prima del resto del loro audio.',
  'Microphone sends': 'Il microfono invia',
  'Untouched sound, for an acoustic instrument and the voice.': 'Suono intatto, per uno strumento acustico e la voce.',
  'The browser’s speech processing: removes noise and echo, and part of the music.':
    'L’elaborazione vocale del browser: toglie rumore ed eco, e parte della musica.',
  'Voice only during MIDI': 'Solo voce durante il MIDI',
  'Echo cancelling runs now': 'Cancellazione dell’eco in funzione',
  'echo cancelled': 'eco cancellata',
  'The speakers’ sound is taken out of the microphone, so the others do not hear themselves.':
    'L’audio degli altoparlanti viene tolto dal microfono, così gli altri non sentono sé stessi.',
  'Nothing reaches the microphone: nothing is taken out.': 'Al microfono non arriva niente: non si toglie niente.',
  'Standard: the browser’s, removes echo reliably but turns the playing here down a little while the others play. Music-safe (the default on phones, tablets and in Safari): never turns the playing down, may leave a little echo on small speakers. A backing track is always taken out.':
    'Standard: quella del browser, toglie l’eco in modo affidabile ma abbassa un po’ il suono qui mentre gli altri suonano. Adatta alla musica (predefinita su telefoni, tablet e in Safari): non abbassa mai il suono, può lasciare un po’ d’eco su altoparlanti piccoli. Una base musicale viene sempre tolta.',
  'Others’ notes on': 'Note degli altri su',
  'Notes wait for sound': 'Note a tempo con l’audio',
  'their notes wait {ms} ms': 'le loro note aspettano {ms} ms',
  'Wearing headphones?': 'Hai le cuffie?',
  Yes: 'Sì',
  'No, speakers': 'No, altoparlanti',
  'Studio sound: nothing processed, the lowest delay.': 'Suono da studio: nessuna elaborazione, il ritardo più basso.',
  'The others’ sound is taken out of your microphone, so they never hear themselves.':
    'L’audio degli altri viene tolto dal tuo microfono, così non sentono mai sé stessi.',
  'Speech processing, for talking in a noisy room (it takes part of the music out).':
    'Elaborazione vocale, per parlare in una stanza rumorosa (toglie parte della musica).',
  'Chosen for every output (Settings → Sound).': 'Scelto per tutte le uscite (Impostazioni → Audio).',
  'Guessed: browsers do not say whether it is headphones. Choose to be sure.':
    'Ipotesi: i browser non dicono se sono cuffie. Indicalo tu per andare sul sicuro.',
  'For this visit only: this browser does not say whether headphones are plugged in.':
    'Solo per questa visita: questo browser non dice se le cuffie sono collegate.',
  'as you said': 'come hai detto',
  'Remembered for {name}.': 'Ricordato per {name}.',
  'Guessed from its name ({name}): browsers do not say whether it is headphones. Choose to be sure.':
    'Ipotesi dal nome ({name}): i browser non dicono se sono cuffie. Indicalo tu per andare sul sicuro.',
  'More in Settings': 'Altro nelle impostazioni',
  voice: 'voce',
  'Sound: {mode}': 'Audio: {mode}',
  speakers: 'altoparlanti',
  'Tap to change': 'Tocca per cambiare',
  'Automatic level (on speakers)': 'Livello automatico (con altoparlanti)',
  'As said for this output, else guessed from its name (browsers do not tell).':
    'Come indicato per questa uscita, altrimenti dedotto dal nome (i browser non lo dicono).',
  'Before the track starts: one bar of clicks at the metronome’s tempo ({beats} beats at {bpm} BPM)':
    'Prima che parta la traccia: una battuta di clic al tempo del metronomo ({beats} movimenti a {bpm} BPM)',
  'Count-in': 'Conteggio',
  Metronome: 'Metronomo',
  Tuner: 'Accordatore',
  'Music tools': 'Strumenti musicali',
  'in use': 'in uso',
  'Hide the music tools': 'Nascondi gli strumenti musicali',
  'Quarter notes': 'Semiminime',
  'Eighth notes': 'Crome',
  Triplets: 'Terzine',
  'Sixteenth notes': 'Semicrome',
  'Stop the metronome': 'Ferma il metronomo',
  'Start the metronome': 'Avvia il metronomo',
  'Start the metronome: it plays for everyone, in time': 'Avvia il metronomo: suona per tutti, a tempo',
  'Tempo, beats per minute': 'Tempo, battiti al minuto',
  'Tap a few times in the tempo you want': 'Batti qualche volta al tempo che vuoi',
  Tap: 'Batti',
  'Beats in a bar': 'Movimenti per battuta',
  Beats: 'Movimenti',
  'Clicks per beat': 'Clic per movimento',
  'The first beat of each bar sounds higher': 'Il primo movimento di ogni battuta suona più acuto',
  Accent: 'Accento',
  'Who plays along hears it on time; the others hear it a little later, in time with them. Choose them here; otherwise it is whoever starts it.':
    'Chi suona insieme lo sente a tempo; gli altri lo sentono un po’ dopo, a tempo con quella persona. Scegli qui chi è; altrimenti è chi lo avvia.',
  'Metronome volume, on this device only': 'Volume del metronomo, solo su questo dispositivo',
  'Cents off the note': 'Cent di scarto dalla nota',
  'Play or sing a note': 'Suona o canta una nota',
  'The pitch of A4 your ensemble tunes to': 'L’altezza del La4 su cui si accorda il tuo gruppo',
  'Reference pitch of A4': 'Altezza di riferimento del La4',
  Music: 'Musica',
  'Listening…': 'In ascolto…',
  'Two short sounds from your speakers: if your microphone hears them, you are on speakers. Takes 2 seconds.':
    'Due brevi suoni dagli altoparlanti: se il microfono li sente, stai usando gli altoparlanti. Ci vogliono 2 secondi.',
  'Playing two short sounds…': 'Due brevi suoni in riproduzione…',
  'Speakers: your microphone hears them, so their sound is taken out of it.':
    'Altoparlanti: il microfono li sente, quindi il loro audio viene tolto dal microfono.',
  'Round trip {ms} ms.': 'Andata e ritorno {ms} ms.',
  'Headphones: nothing reaches your microphone, so nothing is processed.':
    'Cuffie: al microfono non arriva niente, quindi non viene elaborato niente.',
  'On speakers after all? Turn them up and check again.': 'Usi gli altoparlanti? Alza il volume e ripeti la prova.',
  'Bluetooth headphones can add a fifth of a second: to measure theirs, hold one earcup against your microphone and press Measure.':
    'Le cuffie Bluetooth possono aggiungere un quinto di secondo: per misurare le tue, tieni un padiglione contro il microfono e premi Misura.',
  Measure: 'Misura',
  'Headphones: {ms} ms more than the browser says. What the others play in time with you now waits for it.':
    'Cuffie: {ms} ms in più di quanto dice il browser. Ora ciò che gli altri suonano a tempo con te ne tiene conto.',
  'Headphones: no more delay than the browser says.': 'Cuffie: nessun ritardo oltre quello che dice il browser.',
  'Still nothing: hold the earcup closer to the microphone, turn the volume up, and try again.':
    'Ancora niente: avvicina il padiglione al microfono, alza il volume e riprova.',
  'The microphone could not be opened for the check.': 'Impossibile aprire il microfono per la prova.',
  Lesson: 'Lezione',
  'The host has locked recording.': 'L’host ha bloccato la registrazione.',
  'This browser cannot record.': 'Questo browser non può registrare.',
  'Little space left on this device: the recording may stop early.':
    'Poco spazio libero su questo dispositivo: la registrazione potrebbe fermarsi prima.',
  'You started recording. Everyone is told.': 'Hai avviato la registrazione. Tutti ricevono un avviso.',
  'The recording could not start.': 'Impossibile avviare la registrazione.',
  'Storage ran out: the recording was kept up to that point.':
    'Spazio esaurito: la registrazione è stata salvata fino a quel punto.',
  '{name} started recording.': '{name} ha avviato la registrazione.',
  '{name} stopped recording.': '{name} ha fermato la registrazione.',
  "{name}'s screen": 'Schermo di {name}',
  'Stop recording and save the file': 'Ferma la registrazione e salva il file',
  'Saving…': 'Salvataggio…',
  'Recorded on their device': 'Registrato sul suo dispositivo',
  '{name} is recording': '{name} sta registrando',
  '{names} are recording': '{names} stanno registrando',
  'Record the lesson': 'Registra la lezione',
  'Everyone you see and hear, as on your screen, saved as a video on this device when you stop. Everyone is told.':
    'Tutti quelli che vedi e senti, come sul tuo schermo, salvati come video su questo dispositivo quando ti fermi. Tutti ricevono un avviso.',
  Picture: 'Immagine',
  'About 1.2 GB an hour': 'Circa 1,2 GB all’ora',
  'About 2.3 GB an hour': 'Circa 2,3 GB all’ora',
  'Each person’s sound in its own file too': 'Anche l’audio di ognuno in un file separato',
  'For editing later: one sound file per person, besides the video.':
    'Per il montaggio: un file audio per persona, oltre al video.',
  'Start recording': 'Avvia registrazione',
  'Stop and save': 'Ferma e salva',
  'A recording was interrupted': 'Una registrazione si è interrotta',
  '{when}, {length}: everything up to the last second was kept.':
    '{when}, {length}: è stato salvato tutto fino all’ultimo secondo.',
  Save: 'Salva',
  'Save it': 'Salvala',
  Recording: 'Registrazione',
  'The last ones stay on this device for up to two weeks, in case a file needs saving again:':
    'Le ultime restano su questo dispositivo fino a due settimane, nel caso un file vada salvato di nuovo:',
  'There is no room left on this device. Free some space, then record again.':
    'Non c’è più spazio su questo dispositivo. Libera un po’ di spazio, poi registra di nuovo.',
  'This recording is gone: the browser has deleted it': 'Questa registrazione è perduta: il browser l’ha cancellata',
  'When a disk is full, browsers may delete what sites keep on it, all at once. Free some space (a few GB), then record again.':
    'Quando un disco è pieno, i browser possono cancellare in un colpo solo tutto ciò che i siti vi conservano. Libera spazio (qualche GB), poi registra di nuovo.',
  '1 sound file': '1 file audio',
  '{n} sound files': '{n} file audio',
  interrupted: 'interrotta',
  'Save again': 'Salva di nuovo',
  Delete: 'Elimina',
  Record: 'Registra',
  'Recording · {time}': 'Registrazione · {time}',
  'Saved on this device': 'Salvato su questo dispositivo',
  '{name} holds the shared controls': '{name} ha i comandi condivisi',
  'The host': 'L’host',
  'Everyone can use the shared controls again': 'Tutti possono di nuovo usare i comandi condivisi',
  'The track, the metronome and recording.': 'La traccia, il metronomo e la registrazione.',
  '{name} holds the shared controls.': '{name} ha i comandi condivisi.',
  'Only I control the shared tools': 'Solo io controllo gli strumenti condivisi',
  'The backing track, the metronome, recording, and the others’ sound settings. Everyone keeps their own microphone, camera and volume. Released if you leave.':
    'La base musicale, il metronomo, la registrazione e le impostazioni audio degli altri. Ognuno tiene il proprio microfono, fotocamera e volume. Si liberano se esci.',
  '{name} opened this room and holds the shared controls: the track, the metronome and recording.':
    '{name} ha aperto questa stanza e ha i comandi condivisi: la traccia, il metronomo e la registrazione.',
  '{name} opened this room.': '{name} ha aperto questa stanza.',
  'The host decides who can join while holding the controls.': 'Finché ha i comandi, l’host decide chi può entrare.',
  'Scores can be up to 60 MB.': 'Gli spartiti possono arrivare a 60 MB.',
  'Not a score': 'Non è uno spartito',
  'Choose a PDF, or a photo of the page.': 'Scegli un PDF o una foto della pagina.',
  annotated: 'annotato',
  '{name} closed the score': '{name} ha chiuso lo spartito',
  '{name} shared a score: {file}': '{name} ha condiviso uno spartito: {file}',
  Score: 'Spartito',
  'Score: {name}': 'Spartito: {name}',
  'Score tools': 'Strumenti dello spartito',
  'Previous page': 'Pagina precedente',
  '{n} of {total}': '{n} di {total}',
  'Delete {name}': 'Elimina {name}',
  'Save {name}': 'Salva {name}',
  'Save {name} again': 'Salva di nuovo {name}',
  'Next page': 'Pagina successiva',
  'Go to page': 'Vai alla pagina',
  'Scroll and zoom': 'Scorri e zooma',
  Pen: 'Penna',
  Highlighter: 'Evidenziatore',
  Text: 'Testo',
  Eraser: 'Gomma',
  'Ink colour': 'Colore inchiostro',
  Red: 'Rosso',
  Blue: 'Blu',
  Green: 'Verde',
  Orange: 'Arancione',
  Purple: 'Viola',
  Black: 'Nero',
  Undo: 'Annulla',
  Redo: 'Ripeti',
  'Zoom out': 'Riduci',
  'Zoom in': 'Ingrandisci',
  'The whole page': 'Pagina intera',
  'Save with the annotations (PDF)': 'Salva con le annotazioni (PDF)',
  'Close the score for everyone': 'Chiudi lo spartito per tutti',
  'Hide the score': 'Nascondi lo spartito',
  'This PDF asks for a password. Save a copy without it (print it to a PDF), and open that.':
    'Questo PDF chiede una password. Salvane una copia senza password (stampalo in PDF) e apri quella.',
  'This file could not be opened.': 'Impossibile aprire questo file.',
  'This page could not be shown.': 'Impossibile mostrare questa pagina.',
  'Receiving {name}… {pct}%': 'Ricezione di {name}… {pct}%',
  'Opening {name}…': 'Apertura di {name}…',
  'Type, then Enter': 'Scrivi, poi Invio',
  'Back to scrolling': 'Torna allo scorrimento',
  'Camera on or off': 'Accendi o spegni la fotocamera',
  'In the lesson': 'Durante la lezione',
  'Keyboard shortcuts': 'Scorciatoie da tastiera',
  'M mutes, V turns the camera off, Space plays the track, T starts the metronome… Press ? in the lesson for all of them.':
    'M disattiva il microfono, V la fotocamera, Spazio avvia la base, T il metronomo… Premi ? durante la lezione per vederle tutte.',
  'Microphone on or off': 'Attiva o disattiva il microfono',
  'On the score': 'Sullo spartito',
  'Play or pause the backing track': 'Avvia o metti in pausa la base musicale',
  Playing: 'Suonare',
  'Previous or next page': 'Pagina precedente o successiva',
  'Show the shortcuts': 'Mostra le scorciatoie',
  Space: 'Spazio',
  'Start or stop the metronome': 'Avvia o ferma il metronomo',
  'These shortcuts': 'Queste scorciatoie',
  'While the computer keyboard plays the on-screen piano, its letters and Space are notes and the pedal.':
    'Quando la tastiera del computer suona il pianoforte sullo schermo, le sue lettere e lo Spazio sono note e pedale.',
  'Share a screen': 'Condividi uno schermo',
  'Stop sharing the screen': 'Smetti di condividere lo schermo',
  'A window, a tab with its sound, or everything': 'Una finestra, una scheda con il suo audio o tutto',
  'A phone as a camera': 'Un telefono come videocamera',
  'Allow the camera when asked.': 'Consenti la fotocamera quando richiesto.',
  'Connecting to {name}’s lesson…': 'Connessione alla lezione di {name}…',
  'Four phones at most: take one away to add another.':
    'Al massimo quattro telefoni: togline uno per aggiungerne un altro.',
  'Live: a camera of {name}': 'In diretta: una videocamera di {name}',
  'More cameras': 'Altre videocamere',
  'On the hands, the bow, the pedals': 'Sulle mani, l’archetto, i pedali',
  'On your hands, the bow, the pedals: scan this with your phone’s camera and set it where it sees best. It joins as your camera, with no sound. Everyone sees it next to you.':
    'Sulle tue mani, l’archetto, i pedali: inquadra questo codice con la fotocamera del telefono e posizionalo dove vede meglio. Entra come tua videocamera, senza audio. Tutti lo vedono accanto a te.',
  'Open the camera app on the phone and point it at the code.': 'Apri la fotocamera del telefono e inquadra il codice.',
  'Or a second camera on this computer…': 'Oppure una seconda videocamera su questo computer…',
  'Phone {n}': 'Telefono {n}',
  'Prop the phone up. Keep it plugged in for a long lesson.':
    'Appoggia il telefono. Tienilo in carica per una lezione lunga.',
  'Show the keys from above, your hands or your feet next to your face. The others see all of them.':
    'Mostra la tastiera dall’alto, le mani o i piedi accanto al tuo viso. Gli altri vedono tutto.',
  'Take away': 'Togli',
  'The camera could not be opened': 'Impossibile aprire la fotocamera',
  'Your phone is connected as a camera': 'Il tuo telefono è collegato come videocamera',
  phone: 'telefono',
  '{name} added a camera': '{name} ha aggiunto una videocamera',
  '{name} took this camera away': '{name} ha tolto questa videocamera',
  'Blur my background': 'Sfoca lo sfondo',
  'Close the video for everyone': 'Chiudi il video per tutti',
  'Done on this device; the first time takes a few seconds to load. It uses some battery.':
    'Avviene su questo dispositivo; la prima volta il caricamento richiede qualche secondo. Consuma un po’ di batteria.',
  'Electric piano': 'Piano elettrico',
  'Empty the library': 'Svuota la libreria',
  'Five minutes left': 'Mancano cinque minuti',
  'Grand piano': 'Pianoforte a coda',
  'Headphones are best: a browser cannot take YouTube’s sound out of the microphone.':
    'Meglio le cuffie: un browser non può togliere l’audio di YouTube dal microfono.',
  'Hide the video': 'Nascondi il video',
  'Show the video': 'Mostra il video',
  'Lesson length': 'Durata della lezione',
  'Lesson time': 'Tempo della lezione',
  'Lesson timer': 'Timer della lezione',
  'Library on this device': 'Libreria su questo dispositivo',
  'No end': 'Senza fine',
  'No score open. A PDF or a photo of the page: everyone sees it, and can write on it.':
    'Nessuno spartito aperto. Un PDF o una foto della pagina: tutti lo vedono e possono scriverci sopra.',
  'The blur could not start: check the connection, or try an up-to-date Chrome, Edge or Firefox.':
    'La sfocatura non è riuscita ad avviarsi: controlla la connessione o prova Chrome, Edge o Firefox aggiornati.',
  'Only for you, in the top bar: the time since the lesson started, or the time left, with a soft chime five minutes before the end.':
    'Solo per te, nella barra in alto: il tempo dall’inizio della lezione, o quello che resta, con un leggero segnale cinque minuti prima della fine.',
  'Open a score': 'Apri uno spartito',
  'Or a YouTube link, watched together in time': 'Oppure un link YouTube, da guardare insieme a tempo',
  Organ: 'Organo',
  'Position in the video': 'Posizione nel video',
  Recent: 'Recenti',
  'Show the lesson timer': 'Mostra il timer della lezione',
  'Start again from now': 'Ricomincia da adesso',
  Strings: 'Archi',
  'The lesson ends at {time}.': 'La lezione finisce alle {time}.',
  'The tracks and scores of your lessons will be kept here, to reopen with one tap. Never uploaded.':
    'Le tracce e gli spartiti delle tue lezioni saranno conservati qui, da riaprire con un tocco. Mai caricati online.',
  'Time is up': 'Tempo scaduto',
  'Time left in the lesson': 'Tempo rimasto della lezione',
  'You shared a YouTube video': 'Hai condiviso un video YouTube',
  'YouTube could not be reached from here.': 'YouTube non è raggiungibile da qui.',
  'YouTube video': 'Video YouTube',
  '{name} shared a YouTube video': '{name} ha condiviso un video YouTube',
  '{n} file, {size}: the tracks and scores of your lessons, kept here to reopen with one tap. Never uploaded.':
    '{n} file, {size}: le tracce e gli spartiti delle tue lezioni, conservati qui da riaprire con un tocco. Mai caricati online.',
  '{n} files, {size}: the tracks and scores of your lessons, kept here to reopen with one tap. Never uploaded.':
    '{n} file, {size}: le tracce e gli spartiti delle tue lezioni, conservati qui da riaprire con un tocco. Mai caricati online.',
  '{n} min': '{n} min',
  '{n} minutes: the lesson’s length.': '{n} minuti: la durata della lezione.',
  'Piano, track, score, metronome and tuner': 'Pianoforte, traccia, spartito, metronomo e accordatore',
  'A YouTube video, watched together in time': 'Un video YouTube, guardato insieme a tempo',
  'On the built-in instrument, here and for the others. Your own instrument keeps its sound.':
    'Sullo strumento integrato, qui e per gli altri. Il tuo strumento mantiene il suo suono.',
  'Your playing sounds as': 'Ciò che suoni ha il suono di',
  'The microphone could not be opened for the tuner.': 'Impossibile aprire il microfono per l’accordatore.',
  'You stopped recording: {file} is saved on this device.':
    'Hai interrotto la registrazione: {file} è salvato su questo dispositivo.',
  'This recording was saved without its sound. Try again; if it happens again, try another browser.':
    'Questa registrazione è stata salvata senza audio. Riprova; se succede di nuovo, prova un altro browser.',
  'Show fewer': 'Mostra meno',
  'Show all {n}': 'Mostra tutti e {n}',
  'Studio sound: nothing processed, the lowest delay. Wired is best: Bluetooth adds some.':
    'Suono da studio: nessuna elaborazione, il ritardo minimo. Meglio con il cavo: il Bluetooth ne aggiunge un po’.',
  'Your microphone is still on “Voice only”, for talking: it takes part of the music out. To play, answer the question.':
    'Il tuo microfono è ancora su “Solo voce”, per parlare: toglie una parte della musica. Per suonare, rispondi alla domanda.',
  'Your background is not blurred': 'Il tuo sfondo non è sfocato',
  'This device could not keep up, and the lesson comes first.':
    'Questo dispositivo non stava al passo, e la lezione viene prima.',
  'Turned off: this device could not keep up, and the lesson comes first.':
    'Disattivato: questo dispositivo non stava al passo, e la lezione viene prima.',
  'A phone or a tablet plays the lesson where it plays everything else: on your headphones as soon as they are connected.':
    'Un telefono o un tablet riproduce la lezione dove riproduce tutto il resto: nelle tue cuffie appena sono collegate.',
  'This browser plays the lesson on your computer’s sound output, all of it on the same one: to use an audio interface or other headphones, choose it in your system’s sound settings (on a Mac: System Settings → Sound → Output). Chrome and Edge can choose it here.':
    'Questo browser riproduce tutta la lezione sull’uscita audio del computer, tutta sulla stessa: per usare un’interfaccia audio o altre cuffie, sceglila nelle impostazioni audio del sistema (su Mac: Impostazioni di Sistema → Suono → Uscita). Chrome ed Edge permettono di sceglierla qui.',
  'Measuring your speakers’ delay': 'Misurazione del ritardo dei tuoi altoparlanti',
  'Two short sounds, once: so the others hear you in time with the track and the metronome.':
    'Due brevi suoni, una volta sola: perché gli altri ti sentano a tempo con la traccia e il metronomo.',
  '{name} still sounds behind the clicks and the track here? Press + to play them later. Ahead? Press −. Kept for {name}.':
    '{name} suona ancora in ritardo sui clic e sulla traccia qui? Premi + per riprodurli più tardi. In anticipo? Premi −. Salvato per {name}.',
  'Earlier here': 'Prima qui',
  'Later here': 'Più tardi qui',
  'Set by ear: back to what was worked out': 'Regolato a orecchio: torna al valore calcolato',
  'It is the default on phones, tablets and in Safari: their own echo cancelling is made for telephone calls, and can take a piano out altogether.':
    'È l’opzione predefinita su telefoni, tablet e in Safari: la loro cancellazione dell’eco è fatta per le telefonate e può far sparire del tutto un pianoforte.',
  'On phones, tablets and in Safari it is made for telephone calls, and can take a piano out altogether: Music-safe keeps it.':
    'Su telefoni, tablet e in Safari è fatta per le telefonate e può far sparire del tutto un pianoforte: «Adatta alla musica» lo conserva.',
  'sent as soon as someone joins': 'inviato appena entra qualcuno',
  'on your other device; whoever joins gets it too': 'sull’altro tuo dispositivo; lo riceverà anche chi entra',
  'not sent': 'non inviato',
  'This camera is stopped': 'Questa fotocamera è ferma',
  'Connected · sounds what the others play': 'Collegato · suona le note degli altri',
  '{name} is an observer: their microphone is theirs to set.':
    '{name} è un osservatore: il suo microfono si regola solo sul suo dispositivo.',
  'Play with the computer keyboard: the letters of the middle row are the white keys, those above them the black ones, the first two of the bottom row change the octave, and Space is the pedal':
    'Suona con la tastiera del computer: le lettere della fila centrale sono i tasti bianchi, quelle sopra i neri, le prime due della fila in basso cambiano ottava e Spazio è il pedale',
  'Lower keys': 'Tasti più gravi',
  'Higher keys': 'Tasti più acuti',
  'The screen could not be shared': 'Impossibile condividere lo schermo',
  'Try another window or tab. On a Mac, the browser needs the permission for it in the system settings.':
    'Prova con un’altra finestra o scheda. Su un Mac, al browser serve il permesso nelle impostazioni di sistema.',
  'This device has no Bluetooth, or {browser} may not use it. A USB cable works as well.':
    'Questo dispositivo non ha il Bluetooth, o {browser} non può usarlo. Va bene anche un cavo USB.',
  'Not heard by {names}: it does not open on their device. An MP3 of up to 15 minutes plays everywhere.':
    'Non la sente {names}: non si apre sul suo dispositivo. Un MP3 fino a 15 minuti si riproduce ovunque.',
  'Not heard by {names} yet: a part of the app could not be downloaded there. It is tried again by itself.':
    '{names} non la sente ancora: sul suo dispositivo non è stata scaricata una parte dell’app. Riprova da solo.',
  'Not seen by {names}: YouTube does not play the video there.':
    'Non lo vede {names}: YouTube non riproduce il video lì.',
  'Still on its way to {names}.': 'Ancora in viaggio verso {names}.',
  '{name} does not hear you yet: their browser waits for a tap.':
    '{name} non ti sente ancora: il suo browser aspetta un tocco sullo schermo.',
  '{name} does not see you for now: the connection has room for the sound only.':
    '{name} per ora non ti vede: nella connessione c’è posto solo per il suono.',
  'Picture paused, to keep the sound whole': 'Immagine in pausa, perché il suono resti intero',
  'Not seen by {names}: it does not open on their device.': 'Non lo vede {names}: non si apre sul suo dispositivo.',
  'This is not the link of one YouTube video. Open the video there, then Share → Copy.':
    'Questo non è il link di un video YouTube. Apri lì il video, poi Condividi → Copia.',
  'Not usable like this: the address starts with turn: or turns:, and has a username and a credential.':
    'Così non si può usare: l’indirizzo inizia con turn: o turns:, e ha un nome utente e una credenziale.',
  'This track is too long': 'Questa traccia è troppo lunga',
  'It plays from memory: on this device, a track can be up to {n} minutes.':
    'Viene riprodotta dalla memoria: su questo dispositivo una traccia può durare fino a {n} minuti.',
  'The score was closed, with what was written on it': 'Lo spartito è stato chiuso, con quello che c’era scritto sopra',
  'The score could not be saved': 'Impossibile salvare lo spartito',
  'What was written is still here. Please try again.': 'Quello che è stato scritto è ancora qui. Riprova.',
  'from {time}': 'da {time}',
  'If its file is not in your downloads, free some space, then save it again from Settings → Room.':
    'Se il file non è tra i tuoi download, libera un po’ di spazio e salvalo di nuovo da Impostazioni → Stanza.',
  'The recording stopped by itself': 'La registrazione si è fermata da sola',
  'What was recorded until then is saved. You can start another one.':
    'Quello che era stato registrato fino a quel momento è salvato. Puoi avviarne un’altra.',
  'Your recording is saved on this device': 'La tua registrazione è salvata su questo dispositivo',
  'The recording could not be saved as a file': 'Impossibile salvare la registrazione come file',
  'It is still on this device: try again from Settings → Room.':
    'È ancora su questo dispositivo: riprova da Impostazioni → Stanza.',
  'An older recording was removed to make room for this one':
    'Una registrazione precedente è stata eliminata per fare spazio a questa',
  '{n} older recordings were removed to make room for this one':
    '{n} registrazioni precedenti sono state eliminate per fare spazio a questa',
  'Only spare copies kept here are removed: the files you saved stay where they are.':
    'Vengono eliminate solo le copie di riserva conservate qui: i file che hai salvato restano dove sono.',
  'The others do not hear you': 'Gli altri non ti sentono',
  'Your system has silenced the microphone: a call, another app, or a key that mutes it.':
    'Il sistema ha silenziato il microfono: una chiamata, un’altra app o un tasto che lo disattiva.',
  'Stay muted': 'Resta in muto',
  'The check could not tell. Please choose yourself: headphones or speakers.':
    'La prova non è riuscita a capirlo. Scegli tu: cuffie o altoparlanti.',
  'No sound can be played for the check right now. Try again in a moment.':
    'In questo momento non si può riprodurre alcun suono per la prova. Riprova tra un attimo.',
  'Save the score': 'Salva lo spartito',
  'With what was written on it, which is gone once everyone has left.':
    'Con quello che vi è stato scritto, che va perso quando tutti sono usciti.',
  'Its owner lets this video be played on YouTube only. Another one of the piece may work.':
    'Il proprietario permette di vedere questo video solo su YouTube. Forse un altro dello stesso brano funziona.',
  '{name} is no longer on this device': '{name} non è più su questo dispositivo',
  'This video is no longer on YouTube, or it is private.': 'Questo video non è più su YouTube, oppure è privato.',
  'This video cannot be played here.': 'Questo video non può essere riprodotto qui.',
  'Tap the video to start it here.': 'Tocca il video per avviarlo qui.',
  'The YouTube video is not in the recording, neither its picture nor its sound: browsers keep it apart.':
    'Il video di YouTube non è nella registrazione, né l’immagine né il suono: i browser lo tengono separato.',
  'To go to another room, leave this one first.': 'Per andare in un’altra stanza, esci prima da questa.',
  '{name} did not connect. It can be connected to one device at a time: disconnect it from the other one, or turn it off and on, then try again.':
    '{name} non si è collegato. Può essere collegato a un solo dispositivo alla volta: scollegalo dall’altro, oppure spegnilo e riaccendilo, poi riprova.',
  'Not now': 'Non ora',
  'Not now: Settings, Room keeps it for you': 'Non ora: resta in Impostazioni, Stanza',
  'Delete it for good': 'Elimina per sempre',
  'The score was closed': 'Lo spartito è stato chiuso',
  '{name} closed the score, with what was written on it':
    '{name} ha chiuso lo spartito, con quello che c’era scritto sopra',
  'The track was removed': 'La traccia è stata tolta',
  'The video was closed': 'Il video è stato chiuso',
  '{name} closed the video': '{name} ha chiuso il video',
  '{name} was taken out of the library': '{name} è stato tolto dalla libreria',
  'The library was emptied': 'La libreria è stata svuotata',
  Keep: 'Conserva',
  'The lesson timer started again': 'Il timer della lezione è ripartito da zero',
  'Leave them outside': 'Lascia fuori',
  '{name} stays outside': '{name} resta fuori',
  '{file} cannot be read': 'Impossibile leggere {file}',
  'Is it still where it was? A file kept online (iCloud, OneDrive, Google Drive) has to be downloaded to this device first.':
    'È ancora dov’era? Un file tenuto online (iCloud, OneDrive, Google Drive) va prima scaricato su questo dispositivo.',
  'The others do not see you': 'Gli altri non ti vedono',
  'Your system has stopped the camera: a call, or another app. The picture comes back by itself.':
    'Il sistema ha fermato la fotocamera: una chiamata o un’altra app. L’immagine torna da sola.',
  'The files in the chat are gone once you leave.': 'I file della chat spariscono appena esci.',
  'The chat and its files are gone once you leave.': 'La chat e i suoi file spariscono appena esci.',
  'What waits in the chat for whoever comes is not sent any more.':
    'Quello che in chat aspetta chi entrerà non verrà più inviato.',
  'Do not send it': 'Non inviarlo',
  '{file} cannot be opened yet': '{file} non si può ancora aprire',
  'A part of the app could not be downloaded. Check the internet connection, or reload the page.':
    'Una parte dell’app non è stata scaricata. Controlla la connessione a Internet o ricarica la pagina.',
  'The emoji could not be loaded': 'Impossibile caricare le emoji',
  'Nothing was recorded. Start another one, or try another browser.':
    'Non è stato registrato nulla. Avvia un’altra registrazione o prova un altro browser.',
  'Not all of {names} is in their own file': 'Il file separato di {names} è incompleto',
  'The browser stopped writing it. The recording of the lesson has all of it.':
    'Il browser ha smesso di scriverlo. La registrazione della lezione contiene tutto.',
  'The MIDI of this computer did not start. Close other music programs, then tap Refresh.':
    'Il MIDI di questo computer non si è avviato. Chiudi gli altri programmi musicali, poi tocca Aggiorna.',
  'Reconnecting to {name}…': 'Riconnessione a {name}…',
  '{name} is connected again': 'La connessione con {name} è tornata',
  'Microphone on': 'Microfono acceso',
  'Camera on': 'Fotocamera accesa',
  '{note}, in tune': '{note}, intonato',
  '{note}, {n} cents too high': '{note}, {n} cent troppo alto',
  '{note}, {n} cents too low': '{note}, {n} cent troppo basso',
};
