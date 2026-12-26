// French. Each entry is keyed by the English text the code passes to t() or tn() (see i18n.ts); tests/unit/i18n.test.ts
// checks that none is missing or left over, and that both sides have the same {placeholders} and <markup>.

/** French typography: a non-breaking space before : ; ? ! % and inside « », so they never start a line. */
function spaced(dict: Record<string, string>): Record<string, string> {
  for (const k of Object.keys(dict)) {
    dict[k] = dict[k]
      .replace(/ ([;?!])/g, '\u202f$1')
      .replace(/ ([:%»])/g, '\u00a0$1')
      .replace(/« /g, '«\u00a0');
  }
  return dict;
}

export const FR: Record<string, string> = spaced({
  'You left the lesson': 'Vous avez quitté le cours',
  'Camera and microphone are off. The room stays open for the others.':
    'La caméra et le micro sont coupés. La salle reste ouverte pour les autres.',
  'Rejoin {code}': 'Revenir dans {code}',
  'Back to room {code}': 'Revenir à la salle {code}',
  'New room': 'Nouvelle salle',
  'Something not right? Tell us': 'Un souci ? Dites-le-nous',
  Close: 'Fermer',
  'QR code of the room link': 'QR code du lien de la salle',
  Dismiss: 'Fermer',
  'Good connection': 'Bonne connexion',
  'Fair connection': 'Connexion moyenne',
  'Poor connection': 'Mauvaise connexion',
  Connection: 'Connexion',
  'Your browser is asking': 'Votre navigateur vous demande l’autorisation',
  'Allow notifications in its request, at the top of the window or behind the bell in the address bar.':
    'Autorisez les notifications dans sa demande, en haut de la fenêtre ou derrière la cloche dans la barre d’adresse.',
  'Notifications are blocked': 'Les notifications sont bloquées',
  'Allow them for this site from the icon at the left of the address bar, then come back.':
    'Autorisez-les pour ce site avec l’icône à gauche de la barre d’adresse, puis revenez.',
  'Allow them for this app in the settings of your device, then come back.':
    'Autorisez-les pour cette application dans les réglages de votre appareil, puis revenez.',
  'Open this page in the browser itself, allow them there from the icon at the left of the address bar, then come back.':
    'Ouvrez cette page dans le navigateur lui-même, autorisez-les là avec l’icône à gauche de la barre d’adresse, puis revenez.',
  'Link copied': 'Lien copié',
  'Send it to your teacher or student. They open it and they are in.':
    'Envoyez-le à votre élève ou à votre professeur : il suffit de l’ouvrir pour entrer.',
  'Could not copy': 'Copie impossible',
  'Sonora Live lesson': 'Cours Sonora Live',
  'Join my music lesson on Sonora Live (room {code}):':
    'Rejoignez mon cours de musique sur Sonora Live (salle {code}) :',
  'Invite to this lesson': 'Inviter à ce cours',
  'This room code is not complete, or has a letter that no code uses. Check it, or empty the field.':
    'Ce code de salle est incomplet, ou contient une lettre qu’aucun code n’utilise. Vérifiez-le, ou videz le champ.',
  'The link you opened is not complete, or has a wrong letter. Ask for it again, or correct the code here.':
    'Le lien que vous avez ouvert est incomplet, ou contient une lettre erronée. Demandez-le de nouveau, ou corrigez le code ici.',
  'Room code': 'Code de la salle',
  'Room link': 'Lien de la salle',
  'Copy link': 'Copier le lien',
  'Share…': 'Partager…',
  'Who can join': 'Qui peut entrer',
  'Limit the room to {n} people': 'Limiter la salle à {n} personnes',
  'Anyone else with the link has to knock; someone inside can let them in.':
    'Toute autre personne ayant le lien doit frapper ; quelqu’un à l’intérieur peut la faire entrer.',
  'Anyone with the link or the code can join.': 'Toute personne ayant le lien ou le code peut entrer.',
  'Room size': 'Taille de la salle',
  '{n} person here now, everyone included': '{n} personne présente, vous compris',
  '{n} people here now, everyone included': '{n} personnes présentes, vous compris',
  'Allow one person fewer': 'Une personne de moins',
  'Allow one more person': 'Une personne de plus',
  'Everyone in the room can change this.': 'Tout le monde dans la salle peut modifier ce réglage.',
  'Only you can change this while you hold the controls.':
    'Personne d’autre que vous ne peut modifier ce réglage tant que vous gardez les commandes.',
  'Rooms are private by design: the code is only known to the people you send it to, and everything travels end-to-end encrypted.':
    'Les salles sont privées par nature : seules les personnes à qui vous envoyez le code le connaissent, et tout est chiffré de bout en bout.',
  'Sonora Live installed': 'Sonora Live est installé',
  'Open it from your home screen or apps.': 'Ouvrez-le depuis votre écran d’accueil ou vos applications.',
  'Add to Home Screen': 'Sur l’écran d’accueil',
  'Tap the Share button in Safari, then “Add to Home Screen”.':
    'Touchez le bouton Partager de Safari, puis « Sur l’écran d’accueil ».',
  'Room {code}. Share the room': 'Salle {code}. Partager la salle',
  Room: 'Salle',
  'Limited to {n} people': 'Limitée à {n} personnes',
  'Anyone with the link can join': 'Toute personne ayant le lien peut entrer',
  locked: 'verrouillée',
  open: 'ouverte',
  'Connection details': 'Détails de la connexion',
  relayed: 'relayée',
  'Sound is paused by the browser': 'Le navigateur a mis le son en pause',
  'One tap turns it on.': 'Une touche suffit à le rétablir.',
  'Turn on sound': 'Activer le son',
  "Can't reach the meeting point": 'Point de rencontre injoignable',
  'Check the internet connection. Retrying by itself; connected lessons continue.':
    'Vérifiez la connexion Internet. Nouvel essai automatique ; les cours déjà connectés continuent.',
  '{name} ({role}) is knocking': '{name} ({role}) frappe à la porte',
  'The room is limited to {n} people.': 'La salle est limitée à {n} personnes.',
  'Let in': 'Faire entrer',
  'Joining {code}…': 'Connexion à {code}…',
  'Finding the others and opening a direct connection.': 'Recherche des autres et ouverture d’une connexion directe.',
  'A newer version is in use': 'Une version plus récente est utilisée',
  'The others use a newer Sonora Live. Reload to update, then join again.':
    'Les autres utilisent une version plus récente de Sonora Live. Rechargez pour mettre à jour, puis entrez à nouveau.',
  Reload: 'Recharger',
  'This lesson is full': 'Ce cours est complet',
  "The room is limited to {n} people. We let them know you're knocking: someone inside can let you in.":
    'La salle est limitée à {n} personnes. Nous les prévenons que vous frappez : quelqu’un à l’intérieur peut vous faire entrer.',
  'Waiting to be let in…': 'En attente d’admission…',
  'Start a new room instead': 'Créer plutôt une nouvelle salle',
  You: 'Vous',
  Voice: 'Voix',
  'Lesson controls': 'Commandes du cours',
  'Mute microphone': 'Couper le micro',
  'Unmute microphone': 'Rétablir le micro',
  Mute: 'Couper',
  Unmute: 'Rétablir',
  'Turn camera off': 'Couper la caméra',
  'Turn camera on': 'Activer la caméra',
  Camera: 'Caméra',
  'Sound mode': 'Mode de son',
  Pure: 'Pur',
  'MIDI instrument': 'Instrument MIDI',
  Stop: 'Arrêter',
  Share: 'Partager',
  Flip: 'Inverser',
  React: 'Réagir',
  'React {emoji}': 'Réagir {emoji}',
  Chat: 'Discussion',
  Settings: 'Réglages',
  More: 'Plus',
  'Switch camera': 'Changer de caméra',
  Invite: 'Inviter',
  Leave: 'Quitter',
  'Leave the lesson': 'Quitter le cours',
  'Camera and microphone turn off, and your recording is saved.':
    'La caméra et le micro se coupent, et votre enregistrement est sauvegardé.',
  'Camera and microphone turn off.': 'La caméra et le micro se coupent.',
  Stay: 'Rester',
  Observer: 'Observateur',
  Guest: 'Invité',
  'Someone is knocking': 'Quelqu’un frappe à la porte',
  '{name} ({role}) wants to join your lesson.': '{name} ({role}) souhaite rejoindre votre cours.',
  '{name} joined': '{name} vient d’arriver',
  '{name} ({role}) joined the lesson': '{name} ({role}) a rejoint le cours',
  '{name} joined your lesson': '{name} a rejoint votre cours',
  '{name} left': '{name} a quitté la salle',
  'Lost connection to {name}': 'Connexion perdue avec {name}',
  'They can rejoin with the same link; it reconnects by itself.':
    'Le même lien permet de revenir ; la connexion se rétablit d’elle-même.',
  '{name} left the lesson': '{name} a quitté le cours',
  'What was written above is not shown to those who join now.':
    'Ce qui a été écrit plus haut n’est pas montré à ceux qui arrivent maintenant.',
  'Connection to {name} was lost': 'La connexion avec {name} a été perdue',
  'Your playing no longer reaches the others as MIDI, so your microphone sends your instrument again.':
    'Votre jeu n’arrive plus aux autres en MIDI : votre micro transmet de nouveau votre instrument.',
  '{name} connected': '{name} connecté',
  '{name} disconnected': '{name} déconnecté',
  'It reconnects by itself when it comes back.': 'La connexion se rétablit d’elle-même à son retour.',
  '{name} connected {device}': '{name} a connecté {device}',
  '{name} connected an instrument': '{name} a connecté un instrument',
  'Their playing now reaches you as MIDI.': 'Son jeu vous parvient désormais en MIDI.',
  Someone: 'Quelqu’un',
  'Room limited to {n} people': 'Salle limitée à {n} personnes',
  'Room unlocked': 'Salle déverrouillée',
  'Changed by {name}': 'Modifié par {name}',
  'Sent {file}': 'A envoyé {file}',
  'File too large': 'Fichier trop volumineux',
  'Files up to 50 MB can be shared in the chat.': 'La discussion permet de partager des fichiers jusqu’à 50 Mo.',
  'A folder cannot be shared': 'Un dossier ne peut pas être partagé',
  'Open it, and drop the files that are in it.': 'Ouvrez-le et déposez les fichiers qu’il contient.',
  'No camera found. You can join with sound only.': 'Aucune caméra trouvée. Vous pouvez entrer avec le son seulement.',
  'No microphone found.': 'Aucun micro trouvé.',
  'The camera is used by another app. Close it (Zoom, Teams, another tab), then try again.':
    'La caméra est utilisée par une autre application. Fermez-la (Zoom, Teams, un autre onglet), puis réessayez.',
  'The microphone is used by another app. Close it (Zoom, Teams, another tab), then try again.':
    'Le micro est utilisé par une autre application. Fermez-la (Zoom, Teams, un autre onglet), puis réessayez.',
  'Camera and microphone need a secure (https) page.': 'La caméra et le micro nécessitent une page sécurisée (https).',
  '{browser} cannot use a camera here. Try Chrome, Edge, Safari or Firefox.':
    '{browser} ne peut pas utiliser de caméra ici. Essayez Chrome, Edge, Safari ou Firefox.',
  '{browser} cannot use a microphone here. Try Chrome, Edge, Safari or Firefox.':
    '{browser} ne peut pas utiliser de micro ici. Essayez Chrome, Edge, Safari ou Firefox.',
  'The camera could not start.': 'La caméra n’a pas pu démarrer.',
  'The microphone could not start.': 'Le micro n’a pas pu démarrer.',
  'Sonora Live on GitHub': 'Sonora Live sur GitHub',
  'Install app': 'Installer l’app',
  'Source code on GitHub': 'Code source sur GitHub',
  'Music lessons,': 'Des cours de musique',
  'face to face': 'en face à face',
  ', from anywhere.': ', où que vous soyez.',
  "You're invited to a": 'On vous invite à un',
  lesson: 'cours',
  'Your instrument, heard as it really sounds. Two-way MIDI between pianos. Direct, private, no account and nothing to install.':
    'Votre instrument, entendu tel qu’il sonne vraiment. Le MIDI dans les deux sens, de piano à piano. Direct, privé, sans compte ni rien à installer.',
  'Starting camera…': 'Démarrage de la caméra…',
  'Camera is off': 'La caméra est coupée',
  'Too loud: lower the microphone level': 'Trop fort : baissez le niveau du micro',
  'Microphone level': 'Niveau du micro',
  'Too loud': 'Trop fort',
  Mic: 'Micro',
  'Show my preview unmirrored': 'Afficher mon aperçu sans effet miroir',
  'Mirror my preview': 'Afficher mon aperçu en miroir',
  'Mirror my preview (only for you). Turn it off for a camera pointed at the keys or a score.':
    'Aperçu en miroir (pour vous seulement). Désactivez-le pour une caméra pointée vers le clavier ou une partition.',
  Microphone: 'Micro',
  'Microphone {n}': 'Micro {n}',
  'Camera {n}': 'Caméra {n}',
  'Pure instrument sound': 'Le son pur de l’instrument',
  'Piano-to-piano MIDI': 'MIDI de piano à piano',
  'Game-grade low latency': 'Latence minimale, comme en jeu vidéo',
  'Peer to peer, encrypted': 'Pair à pair, chiffré',
  'Join the lesson': 'Rejoindre le cours',
  'Your room is ready': 'Votre salle est prête',
  'Joining room': 'Vous rejoignez la salle',
  'Room code {code}': 'Code de la salle {code}',
  'Your name': 'Votre nom',
  'e.g. Clara': 'ex. Clara',
  'Enter the room': 'Entrer dans la salle',
  Use: 'OK',
  'Have a code? Join another room': 'Vous avez un code ? Rejoindre une autre salle',
  'No account. No server sees your lesson.': 'Sans compte. Aucun serveur ne voit votre cours.',
  'How it works': 'Fonctionnement',
  Privacy: 'Confidentialité',
  'Camera off': 'Caméra coupée',
  'Connecting…': 'Connexion…',
  '{name} plays over MIDI': '{name} joue en MIDI',
  'Pure · stereo': 'Pur · stéréo',
  'Estimated delay of the sound from {name}': 'Retard estimé du son de {name}',
  'second camera': 'deuxième caméra',
  screen: 'écran',
  'Microphone off': 'Micro coupé',
  'Reconnecting…': 'Reconnexion…',
  'Connecting to a new participant…': 'Connexion à un nouveau participant…',
  'Connecting to {name}…': 'Connexion à {name}…',
  "You're in. Waiting for others…": 'Vous êtes dans la salle. En attente des autres…',
  'Scan to join': 'Scannez pour entrer',
  sent: 'envoyé',
  '“{file}” did not reach {names}.': '« {file} » n’est pas arrivé chez {names}.',
  'tap to open': 'touchez pour ouvrir',
  incomplete: 'incomplet',
  '{n} person': '{n} personne',
  '{n} people': '{n} personnes',
  'Messages and files go straight to the others and disappear when the lesson ends.':
    'Messages et fichiers vont directement aux autres et disparaissent à la fin du cours.',
  'Drop sheet music (PDF, images, MusicXML) here to share it.':
    'Déposez ici une partition (PDF, images, MusicXML) pour la partager.',
  '{names} is typing': '{names} écrit',
  '{names} are typing': '{names} écrivent',
  'Attach a file': 'Joindre un fichier',
  Message: 'Message',
  Emoji: 'Émoji',
  Send: 'Envoyer',
  'Drop to share with everyone': 'Déposez pour partager avec tout le monde',
  "Don't see your instrument?": 'Votre instrument n’apparaît pas ?',
  '<b>Bluetooth piano on Windows?</b> Windows usually keeps Bluetooth MIDI instruments away from browsers (its new MIDI system is still rolling out). Install <a>Perfect Bluetooth MIDI for Windows</a> (free): it connects your piano and shows it here like a USB instrument, or use <b>Connect a Bluetooth instrument</b> above, which works without it in Chrome and Edge.':
    '<b>Piano Bluetooth sous Windows ?</b> Windows tient en général les instruments MIDI Bluetooth à l’écart des navigateurs (son nouveau système MIDI est encore en cours de déploiement). Installez <a>Perfect Bluetooth MIDI for Windows</a> (gratuit) : il connecte votre piano et le fait apparaître ici comme un instrument USB. Vous pouvez aussi utiliser <b>Connecter un instrument Bluetooth</b> ci-dessus, qui s’en passe dans Chrome et Edge.',
  '<b>Bluetooth piano on Windows?</b> Windows usually keeps Bluetooth MIDI instruments away from browsers (its new MIDI system is still rolling out). Install <a>Perfect Bluetooth MIDI for Windows</a> (free): it connects your piano and shows it here like a USB instrument.':
    '<b>Piano Bluetooth sous Windows ?</b> Windows tient en général les instruments MIDI Bluetooth à l’écart des navigateurs (son nouveau système MIDI est encore en cours de déploiement). Installez <a>Perfect Bluetooth MIDI for Windows</a> (gratuit) : il connecte votre piano et le fait apparaître ici comme un instrument USB.',
  '<b>USB:</b> plug the cable in, then tap <b>Refresh</b>. Close other music apps first: on Windows an instrument can be used by one app at a time.':
    '<b>USB :</b> branchez le câble, puis touchez <b>Actualiser</b>. Fermez d’abord les autres applications musicales : sous Windows, un instrument ne peut servir qu’à une application à la fois.',
  '<b>USB:</b> plug it in and tap <b>Refresh</b>.': '<b>USB :</b> branchez-le et touchez <b>Actualiser</b>.',
  '<b>Bluetooth:</b> use <b>Connect a Bluetooth instrument</b> above, or pair it in Audio MIDI Setup → Window → Show MIDI Studio → Bluetooth.':
    '<b>Bluetooth :</b> utilisez <b>Connecter un instrument Bluetooth</b> ci-dessus, ou jumelez-le dans Configuration audio et MIDI → Fenêtre → Afficher le studio MIDI → Bluetooth.',
  '<b>Bluetooth:</b> pair it in Audio MIDI Setup → Window → Show MIDI Studio → Bluetooth, then tap Refresh.':
    '<b>Bluetooth :</b> jumelez-le dans Configuration audio et MIDI → Fenêtre → Afficher le studio MIDI → Bluetooth, puis touchez Actualiser.',
  'Safari has no MIDI support: open this room in Chrome, Edge or Firefox to use your instrument.':
    'Safari ne gère pas le MIDI : ouvrez cette salle dans Chrome, Edge ou Firefox pour utiliser votre instrument.',
  '<b>USB:</b> connect the instrument with a USB OTG adapter (USB-C to USB-B for most pianos), then tap <b>Refresh</b>.':
    '<b>USB :</b> branchez l’instrument avec un adaptateur USB OTG (USB-C vers USB-B pour la plupart des pianos), puis touchez <b>Actualiser</b>.',
  '<b>Bluetooth:</b> turn Bluetooth and location on, then use <b>Connect a Bluetooth instrument</b>.':
    '<b>Bluetooth :</b> activez le Bluetooth et la localisation, puis utilisez <b>Connecter un instrument Bluetooth</b>.',
  '<b>Bluetooth:</b> pair it with your system (bluetoothctl, BlueZ with MIDI support), or enable Web Bluetooth in Chrome at <code>chrome://flags/#enable-experimental-web-platform-features</code>.':
    '<b>Bluetooth :</b> jumelez-le avec votre système (bluetoothctl, BlueZ avec la prise en charge du MIDI), ou activez Web Bluetooth dans Chrome à l’adresse <code>chrome://flags/#enable-experimental-web-platform-features</code>.',
  'USB instruments appear when plugged in; Bluetooth ones with <b>Connect a Bluetooth instrument</b>.':
    'Les instruments USB apparaissent dès qu’ils sont branchés ; les instruments Bluetooth avec <b>Connecter un instrument Bluetooth</b>.',
  'Still nothing? Turn the instrument off and on, try another cable or port, and check that it is not connected to another device (a phone app, for example).':
    'Toujours rien ? Éteignez et rallumez l’instrument, essayez un autre câble ou un autre port, et vérifiez qu’il n’est pas connecté à un autre appareil (une application de téléphone, par exemple).',
  "iPhone and iPad browsers cannot reach MIDI instruments yet (Apple's WebKit has no Web MIDI), whatever the cable. Two free apps open this same room with MIDI:":
    'Les navigateurs de l’iPhone et de l’iPad n’accèdent pas encore aux instruments MIDI (le WebKit d’Apple n’a pas Web MIDI), quel que soit le câble. Deux applications gratuites ouvrent cette même salle avec le MIDI :',
  '<a>Web MIDI Browser</a> for USB and Bluetooth instruments;':
    '<a>Web MIDI Browser</a> pour les instruments USB et Bluetooth ;',
  '<a>Bluefy</a> for Bluetooth instruments.': '<a>Bluefy</a> pour les instruments Bluetooth.',
  'Without them, you still see and hear everything the other side plays, on the built-in piano.':
    'Sans elles, vous voyez et entendez quand même tout ce que joue l’autre côté, sur le piano intégré.',
  'Play together with MIDI': 'Jouer ensemble en MIDI',
  "Connect your digital piano: what you play sounds on the other side's instrument (or the built-in piano), and theirs on yours, at full quality and without going through the microphone.":
    'Connectez votre piano numérique : ce que vous jouez sonne sur l’instrument de l’autre côté (ou sur le piano intégré), et inversement, en pleine qualité et sans passer par le micro.',
  '{browser} cannot connect to MIDI instruments. Open this room in Chrome, Edge or Firefox to use yours. You still hear and see what the others play.':
    '{browser} ne peut pas se connecter aux instruments MIDI. Ouvrez cette salle dans Chrome, Edge ou Firefox pour utiliser le vôtre. Vous voyez et entendez quand même ce que jouent les autres.',
  'Your instrument': 'Votre instrument',
  'Firefox is looking for your instrument, for up to 15 seconds. If it asks, allow it.':
    'Firefox cherche votre instrument, pendant 15 secondes au plus. S’il le demande, autorisez-le.',
  "Allow MIDI access in the browser's prompt…": 'Autorisez l’accès MIDI dans la demande du navigateur…',
  '{browser} cannot connect to MIDI instruments. Open this room in Chrome to use yours. You still hear and see what the others play.':
    '{browser} ne peut pas se connecter aux instruments MIDI. Ouvrez cette salle dans Chrome pour utiliser le vôtre. Vous voyez et entendez quand même ce que jouent les autres.',
  'Firefox found no instrument, or was not allowed to use it. Connect your instrument and switch it on, restart Firefox, open this room again and accept the add-on Firefox offers: this is how it allows MIDI.':
    'Firefox n’a pas trouvé d’instrument, ou n’a pas eu le droit de l’utiliser. Branchez votre instrument et allumez-le, redémarrez Firefox, ouvrez de nouveau cette salle et acceptez le module que Firefox propose : c’est ainsi qu’il autorise le MIDI.',
  'MIDI access was blocked. Allow it from the icon in the address bar (site settings → MIDI devices), then tap Refresh.':
    'L’accès MIDI a été bloqué. Autorisez-le avec l’icône de la barre d’adresse (paramètres du site → appareils MIDI), puis touchez Actualiser.',
  'MIDI access was blocked. Open this page in {browser} itself, allow it there from the icon in the address bar (site settings → MIDI devices), then come back and tap Refresh.':
    'L’accès MIDI a été bloqué. Ouvrez cette page dans {browser} même, autorisez-le là avec l’icône de la barre d’adresse (paramètres du site → appareils MIDI), puis revenez et touchez Actualiser.',
  'MIDI instruments': 'Instruments MIDI',
  'Connected · receiving notes': 'Connecté · notes reçues',
  'Connected · play a few notes to check': 'Connecté · jouez quelques notes pour vérifier',
  'Selected · not connected': 'Sélectionné · non connecté',
  'plays & sounds': 'émet et joue des notes',
  plays: 'émet des notes',
  sounds: 'joue des notes',
  'MIDI port': 'Port MIDI',
  'No instrument found yet. Plug it in (or turn it on), then tap Refresh.':
    'Aucun instrument trouvé pour l’instant. Branchez-le (ou allumez-le), puis touchez Actualiser.',
  'Connect a Bluetooth instrument': 'Connecter un instrument Bluetooth',
  Refresh: 'Actualiser',
  "The others' playing sounds on": 'Le jeu des autres sonne sur',
  "Where the others' notes sound": 'Où sonnent les notes des autres',
  'My instrument': 'Mon instrument',
  'Built-in piano': 'Piano intégré',
  Off: 'Coupé',
  'Test: play C–E–G on my instrument': 'Test : jouer do–mi–sol sur mon instrument',
  'MIDI channel': 'Canal MIDI',
  'Channel: as played': 'Canal : tel que joué',
  'Channel {n}': 'Canal {n}',
  'No instrument output connected: the built-in piano plays meanwhile.':
    'Aucune sortie d’instrument connectée : le piano intégré joue en attendant.',
  'Piano volume': 'Volume du piano',
  'Built-in piano volume': 'Volume du piano intégré',
  'Loading the concert grand · {pct}%': 'Chargement du piano de concert · {pct} %',
  'A Steinway concert grand, four velocity layers, real dampers and pedals. Plays through your speakers or headphones.':
    'Un grand Steinway de concert, quatre couches de vélocité, de vrais étouffoirs et pédales. Joue sur vos haut-parleurs ou votre casque.',
  Options: 'Options',
  'Send my playing to the others': 'Envoyer mon jeu aux autres',
  'Your notes and pedals reach their instrument or built-in piano.':
    'Vos notes et vos pédales parviennent à leur instrument ou à leur piano intégré.',
  'When an instrument is connected.': 'Quand un instrument est connecté.',
  'Show the piano keys': 'Afficher le clavier',
  "Everyone's notes light up, yours in gold; click or touch to play.":
    'Les notes de chacun s’allument, les vôtres en doré ; cliquez ou touchez pour jouer.',
  'Concert hall reverb': 'Réverbération de salle de concert',
  'A touch of room around the built-in piano.': 'Un peu d’espace autour du piano intégré.',
  'In this lesson': 'Dans ce cours',
  'Plays {device} over MIDI': 'Joue sur {device} en MIDI',
  'Plays an instrument over MIDI': 'Joue sur un instrument en MIDI',
  '{device} connected, not sending': '{device} connecté, sans envoi',
  'No MIDI instrument': 'Pas d’instrument MIDI',
  'hears your MIDI': 'entend votre MIDI',
  'MIDI sound off': 'son MIDI coupé',
  'This room': 'Cette salle',
  'Limit to {n} people': 'Limiter à {n} personnes',
  'Others have to knock; someone inside can let them in. Change the size from the lock in the top bar.':
    'Les autres doivent frapper ; quelqu’un à l’intérieur peut les faire entrer. Modifiez la taille avec le cadenas de la barre du haut.',
  Notifications: 'Notifications',
  'Notify me when someone joins': 'Me prévenir quand quelqu’un arrive',
  'A system notification when this tab is in the background, plus a chime.':
    'Une notification du système quand cet onglet est en arrière-plan, et un carillon.',
  'A chime still plays.': 'Un carillon sonne quand même.',
  'Not available in this browser (on iPhone and iPad: install the app first). A chime still plays.':
    'Indisponibles dans ce navigateur (sur iPhone et iPad : installez d’abord l’app). Le carillon sonne quand même.',
  'Your browser asks for permission first. Without it, a chime still plays.':
    'Votre navigateur demande d’abord l’autorisation. Sans elle, le carillon sonne quand même.',
  'Allow notifications': 'Autoriser les notifications',
  Sound: 'Son',
  Video: 'Vidéo',
  General: 'Général',
  Standard: 'Standard',
  High: 'Haute',
  Studio: 'Studio',
  '96 kbps · slow or mobile connections': '96 kbit/s · connexions lentes ou mobiles',
  '192 kbps stereo · recommended': '192 kbit/s stéréo · recommandé',
  '320 kbps stereo · broadcast quality': '320 kbit/s stéréo · qualité diffusion',
  'Data saver · 360p': 'Économie de données · 360p',
  'HD · 720p': 'HD · 720p',
  'Full HD · 1080p': 'Full HD · 1080p',
  Auto: 'Auto',
  'No noise suppression, no automatic volume, stereo when your microphone has it: every sustain, pedal and pianissimo arrives as played.':
    'Ni réduction de bruit, ni volume automatique, et la stéréo si votre micro la permet : chaque tenue, chaque pédale et chaque pianissimo arrive tel que joué.',
  "The browser's speech processing: removes background noise and echo, and part of the music with it.":
    'Le traitement de la parole du navigateur : il supprime le bruit de fond et l’écho, et une partie de la musique avec.',
  'Echo cancelling': 'Annulation d’écho',
  '{name} turned on music-safe echo cancelling on your microphone':
    '{name} a activé l’annulation d’écho préservant la musique sur votre micro',
  '{name} turned off music-safe echo cancelling on your microphone':
    '{name} a désactivé l’annulation d’écho préservant la musique sur votre micro',
  '{name} turned on the automatic level of your microphone': '{name} a activé le niveau automatique de votre micro',
  '{name} turned off the automatic level of your microphone': '{name} a désactivé le niveau automatique de votre micro',
  '{name} turned off the others’ MIDI notes on your side': '{name} a coupé les notes MIDI des autres chez vous',
  '{name} chose where the others’ MIDI notes sound on your side':
    '{name} a choisi où sonnent les notes MIDI des autres chez vous',
  '{name} turned on the others’ MIDI notes on your side': '{name} a activé les notes MIDI des autres chez vous',
  '{name} turned on sending your MIDI': '{name} a activé l’envoi de votre MIDI',
  '{name} turned off sending your MIDI': '{name} a coupé l’envoi de votre MIDI',
  'You can change it back in the Sound tab.': 'Vous pouvez revenir en arrière dans l’onglet Son.',
  muted: 'micro coupé',
  headphones: 'casque',
  'While the piano plays through MIDI, the microphone is set for talking (the piano is not heard twice). Turn off to also sing or play another instrument: long notes would fade.':
    'Quand le piano passe en MIDI, le micro est réglé pour parler (le piano n’est pas entendu deux fois). Désactivez pour chanter ou jouer aussi d’un autre instrument : les notes longues s’éteindraient.',
  'Music-safe': 'Préserve la musique',
  'Brings a quiet microphone up slowly, from the loudest moments, and keeps a forte from clipping: a crescendo stays a crescendo.':
    'Remonte doucement un micro trop faible, d’après les moments les plus forts, et empêche un forte de saturer : un crescendo reste un crescendo.',
  'Send MIDI': 'Envoyer le MIDI',
  'Notes and pedals played on the instrument reach the others.':
    'Les notes et les pédales jouées sur l’instrument arrivent aux autres.',
  'Where the others’ MIDI notes sound on this side: Auto (the instrument if one can play them, else the built-in piano), the built-in piano, the instrument, or not at all (then only what the microphone carries is heard).':
    'Où sonnent ici les notes MIDI des autres : Auto (l’instrument s’il peut les jouer, sinon le piano intégré), le piano intégré, l’instrument, ou nulle part (on n’entend alors que ce que transmet le micro).',
  Piano: 'Piano',
  'The built-in piano': 'Le piano intégré',
  'Instr.': 'Instr.',
  'The instrument connected here': 'L’instrument branché ici',
  'Clean noise (for me)': 'Retirer le bruit (pour moi)',
  'Takes the steady background noise (hiss, a fan) out of what you hear from them, for you only. Adds about 30 ms.':
    'Retire le bruit de fond constant (souffle, ventilateur) de ce que vous entendez de cette personne, pour vous seulement. Ajoute environ 30 ms.',
  'Their sound: when it leaves their side, then your buffer; their MIDI waits that long when in time.':
    'Son son : le temps avant qu’il parte de chez elle, puis votre tampon ; son MIDI attend autant quand il est synchronisé.',
  'Changes to someone else’s settings are made on their device, and they are told.':
    'Les changements des réglages de quelqu’un d’autre se font sur son appareil, et il en est informé.',
  'Automatic level': 'Niveau automatique',
  'Brings a quiet microphone up slowly, from your loudest moments, and keeps a forte from clipping: a crescendo stays a crescendo.':
    'Remonte doucement un micro trop faible, d’après vos moments les plus forts, et empêche un forte de saturer : un crescendo reste un crescendo.',
  'Now: {db} dB.': 'Actuellement : {db} dB.',
  'Your microphone exactly as it comes: set its level in your system’s sound settings.':
    'Votre micro tel quel : réglez son niveau dans les réglages son de votre système.',
  'The sound of your speakers is taken out of your microphone: the others never hear themselves.':
    'Le son de vos haut-parleurs est retiré de votre micro : les autres ne s’entendent jamais eux-mêmes.',
  'the browser’s': 'celle du navigateur',
  'Microphone: voice only': 'Micro : voix seulement',
  'Microphone: instrument and voice': 'Micro : instrument et voix',
  'Your piano now reaches the others as MIDI, so your microphone is set for talking. If you also sing or play another instrument, long notes would fade.':
    'Votre piano arrive maintenant aux autres en MIDI : votre micro est donc réglé pour parler. Si vous chantez ou jouez aussi d’un autre instrument, les notes longues s’éteindraient.',
  '{name} set your microphone to voice only': '{name} a réglé votre micro sur voix seulement',
  '{name} set your microphone to voice only while your piano plays through MIDI':
    '{name} a réglé votre micro sur voix seulement quand votre piano passe en MIDI',
  '{name} set your microphone to instrument and voice': '{name} a réglé votre micro sur instrument et voix',
  '{name} turned off echo cancelling on your microphone': '{name} a désactivé l’annulation d’écho de votre micro',
  '{name} set echo cancelling on your microphone to automatic':
    '{name} a mis l’annulation d’écho de votre micro sur automatique',
  '{name} turned on echo cancelling on your microphone': '{name} a activé l’annulation d’écho de votre micro',
  'Voice only on my microphone while I play through MIDI': 'Voix seulement sur mon micro quand je joue en MIDI',
  'Sound from {name}': 'Le son de {name}',
  'You hear it, so you can tell what it needs. Changes to their microphone are made on their device, and they are told.':
    'C’est vous qui l’entendez : vous savez ce qu’il lui faut. Les changements de son micro se font sur son appareil, et il en est informé.',
  'Their microphone': 'Son micro',
  'Instrument and voice': 'Instrument et voix',
  'Voice only': 'Voix seulement',
  'Voice only while their piano plays through MIDI': 'Voix seulement quand son piano passe en MIDI',
  'Now: their piano reaches you as MIDI, and their microphone is set for talking. Turn off if they also sing or play another instrument: long notes fade.':
    'Actuellement : son piano vous arrive en MIDI, et son micro est réglé pour parler. Désactivez si cette personne chante ou joue aussi d’un autre instrument : les notes longues s’éteignent.',
  'Now: their piano reaches you as MIDI and through their microphone.':
    'Actuellement : son piano vous arrive en MIDI et par son micro.',
  'Their piano does not play through MIDI now.': 'Son piano ne passe pas en MIDI en ce moment.',
  'Echo cancelling on their side': 'Annulation d’écho de son côté',
  'Now: on. You do not hear yourself back from their speakers.':
    'Actuellement : activée. Vous ne vous entendez pas revenir par ses haut-parleurs.',
  'Now: off, they wear headphones.': 'Actuellement : désactivée, il porte un casque.',
  'Now: off. If you hear yourself back, turn it on.':
    'Actuellement : désactivée. Si vous vous entendez en retour, activez-la.',
  'For what you hear only: hiss, a fan, air conditioning are taken out; their instrument and voice stay as they are. Adds about 30 ms.':
    'Pour ce que vous entendez seulement : souffle, ventilateur, climatisation sont retirés ; son instrument et sa voix restent intacts. Ajoute environ 30 ms.',
  'As an observer, you can only change what you hear.':
    'En tant qu’observateur, vous ne pouvez changer que ce que vous entendez.',
  '{name} uses an older version: reload it to change their microphone from here.':
    '{name} utilise une ancienne version : qu’il recharge la page pour que vous puissiez régler son micro d’ici.',
  'voice only': 'voix seulement',
  'Your microphone': 'Votre micro',
  'What the others hear from you. They can change it too, since they hear it.':
    'Ce que les autres entendent de vous. Ils peuvent le changer aussi, puisque ce sont eux qui l’entendent.',
  'Voice only while my piano plays through MIDI': 'Voix seulement quand mon piano passe en MIDI',
  'Now: your piano reaches the others as MIDI, so your microphone is set for talking. Turn off if you also sing or play another instrument (long notes fade), or to send your piano’s sound through the microphone too.':
    'Actuellement : votre piano arrive aux autres en MIDI, votre micro est donc réglé pour parler. Désactivez si vous chantez ou jouez aussi d’un autre instrument (les notes longues s’éteignent), ou pour faire aussi passer le son de votre piano par le micro.',
  'Now: your piano reaches the others as MIDI and through your microphone.':
    'Actuellement : votre piano arrive aux autres en MIDI et par votre micro.',
  'When your piano reaches the others as MIDI, your microphone is set for talking. Turn off if you also sing or play another instrument (long notes would fade), or to send your piano’s sound through the microphone too.':
    'Quand votre piano arrive aux autres en MIDI, votre micro est réglé pour parler. Désactivez si vous chantez ou jouez aussi d’un autre instrument (les notes longues s’éteindraient), ou pour faire aussi passer le son de votre piano par le micro.',
  'Background noise': 'Bruit de fond',
  'Whoever hears it removes it: tap the sound label on someone’s picture to clean the steady noise (hiss, a fan) from what you hear from them.':
    'C’est celui qui l’entend qui le retire : touchez l’étiquette du son sur l’image de quelqu’un pour retirer le bruit constant (souffle, ventilateur) de ce que vous entendez de lui.',
  'Noise reduction (what you hear)': 'Réduction du bruit (ce que vous entendez)',
  'Sound from {name}: what you hear, and how to clean it':
    'Le son de {name} : ce que vous entendez, et comment le nettoyer',
  'Echo cancelled': 'Écho annulé',
  off: 'désactivé',
  on: 'activé',
  'Browser processing': 'Traitement du navigateur',
  echo: 'écho',
  noise: 'bruit',
  volume: 'volume',
  'not available in this browser': 'non disponible dans ce navigateur',
  running: 'en marche',
  '{db} dB removed': '{db} dB retirés',
  Output: 'Sortie',
  'Sound check': 'Vérification du son',
  'Report copied': 'Rapport copié',
  'Copy report': 'Copier le rapport',
  On: 'Activée',
  'Off (headphones)': 'Désactivée (casque)',
  'Echo cancelling is off: wear headphones, or the others will hear themselves.':
    'L’annulation d’écho est désactivée : portez un casque, sinon les autres s’entendront eux-mêmes.',
  Quality: 'Qualité',
  'Audio quality': 'Qualité audio',
  '{quality}. Opus codec, 10 ms frames, no silence suppression.':
    '{quality}. Codec Opus, trames de 10 ms, sans suppression des silences.',
  'Stereo input': 'Entrée stéréo',
  'Mono input': 'Entrée mono',
  "Your microphone is overloaded (it clips on loud passages). Lower its input level in your system's sound settings, or move it a little further from the instrument.":
    'Votre micro sature (il écrête sur les passages forts). Baissez son niveau d’entrée dans les réglages audio du système, ou éloignez-le un peu de l’instrument.',
  'Speakers or headphones': 'Haut-parleurs ou casque',
  Speakers: 'Haut-parleurs',
  'Output {n}': 'Sortie {n}',
  Test: 'Tester',
  'Join and message sounds': 'Sons d’arrivée et de message',
  'A soft chime when someone joins, leaves or writes.': 'Un léger carillon quand quelqu’un arrive, part ou écrit.',
  'Video quality': 'Qualité vidéo',
  '{quality}. Smooth motion is kept first, so hands stay fluid.':
    '{quality}. La fluidité passe en premier : les mains restent fluides.',
  'Second camera': 'Deuxième caméra',
  'Stop second camera': 'Arrêter la deuxième caméra',
  Add: 'Ajouter',
  'Only for you: the others always see the real image.':
    'Pour vous seulement : les autres voient toujours l’image réelle.',
  'Otherwise it starts as you left it.': 'Sinon, elle démarre comme vous l’avez laissée.',
  'Start with the camera off': 'Démarrer avec la caméra coupée',
  'Meeting point': 'Point de rencontre',
  '{up}/{total} rendezvous servers reachable. They only pass the encrypted handshake, nothing of the lesson itself.':
    '{up}/{total} serveurs de rendez-vous joignables. Ils ne font que transmettre la prise de contact chiffrée, rien du cours lui-même.',
  'Connection details appear here once someone joins.':
    'Les détails de la connexion apparaissent ici dès que quelqu’un arrive.',
  'Measuring…': 'Mesure en cours…',
  Path: 'Chemin',
  'Network round trip': 'Aller-retour réseau',
  'Their sound reaches you in (est.)': 'Son de l’autre côté reçu en (est.)',
  'Jitter buffer': 'Tampon de gigue',
  'Audio in / out': 'Audio entrant / sortant',
  'Audio codec': 'Codec audio',
  stereo: 'stéréo',
  mono: 'mono',
  '{n} ms frames': 'trames de {n} ms',
  'Audio packet loss': 'Perte de paquets audio',
  'Video in': 'Vidéo entrante',
  'Video out': 'Vidéo sortante',
  'Strict network? Add a TURN relay': 'Réseau strict ? Ajoutez un relais TURN',
  'Most connections are direct. A few networks (some offices, schools, mobile carriers) block that; a TURN relay gets through. This site already has one configured; you can add your own.':
    'La plupart des connexions sont directes. Quelques réseaux (certains bureaux, écoles, opérateurs mobiles) les bloquent ; un relais TURN passe au travers. Ce site en a déjà un ; vous pouvez ajouter le vôtre.',
  'Most connections are direct. A few networks (some offices, schools, mobile carriers) block that; a TURN relay gets through. You can use your own, for example a free Metered account or your own coturn server.':
    'La plupart des connexions sont directes. Quelques réseaux (certains bureaux, écoles, opérateurs mobiles) les bloquent ; un relais TURN passe au travers. Vous pouvez utiliser le vôtre, par exemple un compte Metered gratuit ou votre propre serveur coturn.',
  Username: 'Nom d’utilisateur',
  'TURN addresses': 'Adresses TURN',
  'TURN username': 'Nom d’utilisateur TURN',
  Credential: 'Mot de passe',
  'TURN credential': 'Mot de passe TURN',
  'Save (used for new connections)': 'Enregistrer (pour les nouvelles connexions)',
  Language: 'Langue',
  Automatic: 'Automatique',
  'Following this browser: {language}.': 'Selon ce navigateur : {language}.',
  'Remote music lessons that sound like the room. Peer-to-peer video, pure instrument sound and two-way MIDI, in the browser. Free and open source (MIT).':
    'Des cours de musique à distance qui sonnent comme dans la pièce. Vidéo de pair à pair, son pur de l’instrument et MIDI dans les deux sens, dans le navigateur. Gratuit et open source (MIT).',
  'Version {version}': 'Version {version}',
  'Source on GitHub': 'Code source sur GitHub',
  'No account. Audio, video, chat, files and MIDI travel directly between the browsers, encrypted (DTLS-SRTP); where a network allows no direct path, through a relay that cannot read them. The short handshake that lets you find each other passes through public rendezvous servers, encrypted with a key made from the room code. Recordings, your library and your preferences stay on this device, and everyone in the lesson is told while someone records.':
    'Pas de compte. Audio, vidéo, discussion, fichiers et MIDI circulent directement entre les navigateurs, chiffrés (DTLS-SRTP) ; quand un réseau ne permet aucun chemin direct, ils passent par un relais qui ne peut pas les lire. La courte prise de contact qui vous permet de vous trouver passe par des serveurs de rendez-vous publics, chiffrée avec une clé tirée du code de la salle. Vos enregistrements, votre bibliothèque et vos préférences restent sur cet appareil, et tout le monde est prévenu quand quelqu’un enregistre le cours.',
  Credits: 'Crédits',
  'Built-in piano: the Splendid Grand Piano (Steinway, public domain samples by Akai, remastered by the SFZ Instruments project) · Fonts: Instrument Serif and Instrument Sans (SIL Open Font License) · Emoji picker: emoji-picker-element · Icons: Lucide':
    'Piano intégré : le Splendid Grand Piano (Steinway, échantillons du domaine public par Akai, remasterisés par le projet SFZ Instruments) · Polices : Instrument Serif et Instrument Sans (SIL Open Font License) · Sélecteur d’émojis : emoji-picker-element · Icônes : Lucide',
  'all credits': 'tous les crédits',
  'limited by the processor': 'limité par le processeur',
  'limited by the network': 'limité par le réseau',
  'limited ({reason})': 'limité ({reason})',
  'this browser': 'ce navigateur',
  'Piano keyboard': 'Clavier de piano',
  'Your sustain pedal': 'Votre pédale de sustain',
  Pedal: 'Pédale',
  'Their sustain pedal': 'Leur pédale de sustain',
  'Their pedal': 'Leur pédale',
  'Loading the grand piano · {pct}%': 'Chargement du piano à queue · {pct} %',
  'Computer keys on · {note}': 'Clavier de l’ordinateur activé · {note}',
  'Play with computer keys': 'Jouer avec le clavier de l’ordinateur',
  'Hide keyboard': 'Masquer le clavier',
  'No direct connection to {name} yet': 'Pas encore de connexion directe avec {name}',
  'No direct connection yet': 'Pas encore de connexion directe',
  "Your two networks don't let the devices reach each other directly. This happens with some mobile networks, guest Wi-Fi, and company or school networks.":
    'Vos deux réseaux ne laissent pas les appareils se joindre directement. Cela arrive avec certains réseaux mobiles, les Wi-Fi invités et les réseaux d’entreprise ou d’école.',
  'Put both devices on the same Wi-Fi (not a guest network).':
    'Mettez les deux appareils sur le même Wi-Fi (pas un réseau invité).',
  "Or share a phone's connection (hotspot) with the other device.":
    'Ou partagez la connexion d’un téléphone (point d’accès) avec l’autre appareil.',
  'Still trying, by itself.': 'Nouvel essai automatique en cours.',
  'Your camera sends a black picture: is its cover closed, or is it switched off by a key on the keyboard?':
    'Votre caméra envoie une image noire : son cache est-il fermé, ou est-elle désactivée par une touche du clavier ?',
  'This browser cannot connect you with anyone: WebRTC is switched off in it, perhaps by an extension. Allow it for this page, or use another browser.':
    'Ce navigateur ne peut vous relier à personne : WebRTC y est désactivé, peut-être par une extension. Autorisez-le pour cette page, ou prenez un autre navigateur.',
  'No picture from your camera: another app may be using it, or it is switched off by a key on the keyboard.':
    'Aucune image de votre caméra : une autre application l’utilise peut-être, ou elle est désactivée par une touche du clavier.',
  "Allow the camera and microphone in your browser's request.":
    'Autorisez la caméra et le micro dans la demande de votre navigateur.',
  'This page is open inside another app, which does not let it use the camera. Open it in {browser} instead: from the menu of this window, or with the link.':
    'Cette page est ouverte dans une autre application, qui ne la laisse pas utiliser la caméra. Ouvrez-la plutôt dans {browser} : depuis le menu de cette fenêtre, ou avec le lien.',
  'This page is open inside another app, which does not let it use the microphone. Open it in {browser} instead: from the menu of this window, or with the link.':
    'Cette page est ouverte dans une autre application, qui ne la laisse pas utiliser le micro. Ouvrez-la plutôt dans {browser} : depuis le menu de cette fenêtre, ou avec le lien.',
  "Allow the camera and microphone in your browser's request, at the top of the window.":
    'Autorisez la caméra et le micro dans la demande de votre navigateur, en haut de la fenêtre.',
  "Camera blocked. Allow it from the icon in {browser}'s address bar: it starts at once.":
    'Caméra bloquée. Autorisez-la avec l’icône de la barre d’adresse de {browser} : elle démarre aussitôt.',
  'Camera blocked. Open this page in {browser} itself, allow it there from the icon in the address bar, then come back: it starts at once.':
    'Caméra bloquée. Ouvrez cette page dans {browser} même, autorisez-la là avec l’icône de la barre d’adresse, puis revenez : elle démarre aussitôt.',
  'Camera blocked. Try again, and allow it when you are asked.':
    'Caméra bloquée. Réessayez, et autorisez-la quand on vous le demande.',
  "Microphone blocked. Allow it from the icon in {browser}'s address bar: it starts at once.":
    'Micro bloqué. Autorisez-le avec l’icône de la barre d’adresse de {browser} : il démarre aussitôt.',
  'Microphone blocked. Open this page in {browser} itself, allow it there from the icon in the address bar, then come back: it starts at once.':
    'Micro bloqué. Ouvrez cette page dans {browser} même, autorisez-le là avec l’icône de la barre d’adresse, puis revenez : il démarre aussitôt.',
  'Microphone blocked. Try again, and allow it when you are asked.':
    'Micro bloqué. Réessayez, et autorisez-le quand on vous le demande.',
  'This device does not let {browser} use the camera. Allow it in its settings, under Privacy & security → Camera, then come back here.':
    'Cet appareil ne laisse pas {browser} utiliser la caméra. Autorisez-le dans ses réglages, sous Confidentialité et sécurité → Caméra, puis revenez ici.',
  'This device does not let {browser} use the microphone. Allow it in its settings, under Privacy & security → Microphone, then come back here.':
    'Cet appareil ne laisse pas {browser} utiliser le micro. Autorisez-le dans ses réglages, sous Confidentialité et sécurité → Microphone, puis revenez ici.',
  'Try again': 'Réessayer',
  'Start again': 'Relancer',
  'Send the link (or the code) to the other person.': 'Envoyez le lien (ou le code) à l’autre personne.',
  'Your camera shows a still image, not you: Windows is blocking it. Check Settings → Privacy & security → Camera, the camera key or cover, and close other apps using it (Teams, Zoom). Then turn the camera off and on below.':
    'Votre caméra affiche une image fixe, pas vous : Windows la bloque. Vérifiez Paramètres → Confidentialité et sécurité → Caméra, la touche ou le cache de la caméra, et fermez les autres applications qui l’utilisent (Teams, Zoom). Puis coupez et rallumez la caméra ci-dessous.',
  'Your camera shows a still image, not you: it may be blocked by the system or used by another app. Close other apps using it, then turn the camera off and on below.':
    'Votre caméra affiche une image fixe, pas vous : elle est peut-être bloquée par le système ou utilisée par une autre application. Fermez les autres applications qui l’utilisent, puis coupez et rallumez la caméra ci-dessous.',
  'Direct, same local network': 'Direct, même réseau local',
  'Direct, across the internet': 'Direct, par Internet',
  'Through a relay server (no direct path)': 'Par un serveur relais (pas de chemin direct)',
  relay: 'relais',
  'Remove steady background noise': 'Retirer le bruit de fond constant',
  Musician: 'Musicien',
  'Scan with a phone or tablet to join this room.':
    'Scannez avec un téléphone ou une tablette pour rejoindre cette salle.',
  'Enter your name and enter the room.': 'Indiquez votre nom et entrez dans la salle.',
  'They open it, and you see and hear each other.': 'Elle l’ouvre, et vous vous voyez et vous entendez.',
  'You are joining to watch and listen, for example as a parent or a guest.':
    'Vous entrez pour regarder et écouter, par exemple comme parent ou invité.',
  'Join as a musician instead': 'Entrer plutôt en musicien',
  'They open the link, or type the code on Sonora Live, and appear here.':
    'Il suffit d’ouvrir le lien, ou de saisir le code sur Sonora Live, pour apparaître ici.',
  'To watch: a parent, a guest': 'Pour regarder : un parent, un invité',
  'With this link they watch and listen, without being asked to play.':
    'Avec ce lien, on regarde et on écoute, sans être invité à jouer.',
  '(To film the keys with a phone: “A phone as a camera”, in Settings, under Video.)':
    '(Pour filmer le clavier avec un téléphone : « Un téléphone comme caméra », dans « Réglages », sous « Vidéo ».)',
  'Copy the link to watch': 'Copier le lien pour regarder',
  'Waiting for the musicians': 'En attente des musiciens',
  'Invite your student or your teacher': 'Invitez votre élève ou votre professeur',
  'Nobody else is here yet': 'Personne d’autre n’est encore là',
  'If they are waiting as well, compare this code with theirs: another code is another room. Then ask for their link.':
    'S’ils attendent eux aussi, comparez ce code avec le leur : un autre code, c’est une autre salle. Demandez-leur alors leur lien.',
  'An older link may lead to another room.': 'Un ancien lien peut mener à une autre salle.',
  'Send the link or the code. They open it and appear here.':
    'Envoyez le lien ou le code : il suffit de l’ouvrir pour apparaître ici.',
  "You'll hear a chime.": 'Un carillon vous préviendra.',
  'Backing tracks can be up to 100 MB.': 'Les pistes d’accompagnement peuvent faire jusqu’à 100 Mo.',
  'Not an audio file': 'Ce n’est pas un fichier audio',
  'Choose an MP3, WAV, FLAC, M4A or OGG file.': 'Choisissez un fichier MP3, WAV, FLAC, M4A ou OGG.',
  '{name} removed the backing track': '{name} a retiré la piste d’accompagnement',
  '{name} shared a backing track: {file}': '{name} a partagé une piste d’accompagnement : {file}',
  'Backing track from {name}': 'Piste d’accompagnement de {name}',
  '{file} plays here in time with the lesson. Set your own volume in the player.':
    '{file} est jouée ici en rythme avec le cours. Réglez votre propre volume dans le lecteur.',
  'This browser cannot play {file}': 'Ce navigateur ne peut pas lire {file}',
  'Try an MP3 or WAV file.': 'Essayez un fichier MP3 ou WAV.',
  Me: 'Moi',
  'Backing track': 'Piste d’accompagnement',
  'Receiving {file} · {pct}%': 'Réception de {file} · {pct} %',
  'Waiting for the track…': 'En attente de la piste…',
  'Waiting for the score…': 'En attente de la partition…',
  'No backing track. Load an audio file: it plays for everyone, in time.':
    'Aucune piste d’accompagnement. Chargez un fichier audio : il est joué chez tout le monde, en rythme.',
  'No backing track.': 'Aucune piste d’accompagnement.',
  Change: 'Changer',
  'Load a track': 'Charger une piste',
  'Remove the track for everyone': 'Retirer la piste pour tout le monde',
  'Hide the player': 'Masquer le lecteur',
  'Back to the start': 'Revenir au début',
  Pause: 'Pause',
  Play: 'Lecture',
  Position: 'Position',
  'Speed (the pitch stays)': 'Vitesse (la hauteur ne change pas)',
  Speed: 'Vitesse',
  Slower: 'Plus lent',
  Faster: 'Plus rapide',
  'Key (the speed stays)': 'Tonalité (la vitesse ne change pas)',
  Key: 'Tonalité',
  'A semitone lower': 'Un demi-ton plus bas',
  'A semitone higher': 'Un demi-ton plus haut',
  'Repeat a passage: set its start and end while it plays, or from the position':
    'Répéter un passage : fixez son début et sa fin pendant la lecture, ou depuis la position',
  'The passage starts here': 'Le passage commence ici',
  'The passage ends here': 'Le passage finit ici',
  'No repeat': 'Ne plus répéter',
  'Who plays or sings along hears the track on time; the others hear it a little later, in time with them. Choose them here; otherwise it is whoever presses Play.':
    'Qui joue ou chante avec la piste l’entend à l’heure ; les autres l’entendent un peu plus tard, en rythme avec cette personne. Choisissez-la ici ; sinon, c’est la personne qui appuie sur Lecture.',
  'In time with': 'En rythme avec',
  'Someone who left': 'Quelqu’un qui est parti',
  '+{ms} ms here': '+{ms} ms ici',
  'My volume': 'Mon volume',
  'Backing track volume, on this device only': 'Volume de la piste d’accompagnement, sur cet appareil seulement',
  'Best with headphones: the track then never reaches your microphone.':
    'Idéal avec un casque : la piste n’atteint alors jamais votre micro.',
  Track: 'Piste',
  'Listening on': 'Écoute sur',
  Headphones: 'Casque',
  'Now: <b>headphones</b> ({name}). Nothing reaches your microphone, so nothing is taken out.':
    'Actuellement : <b>casque</b> ({name}). Rien n’atteint votre micro, donc rien n’est retiré.',
  'Now: <b>speakers</b>. Choose Headphones if you wear some: then nothing is processed.':
    'Actuellement : <b>haut-parleurs</b>. Choisissez Casque si vous en portez un : rien n’est alors traité.',
  'Nothing is taken out of your microphone: only with headphones, or the others hear themselves and it can howl.':
    'Rien n’est retiré de votre micro : seulement avec un casque, sinon les autres s’entendent eux-mêmes et cela peut siffler.',
  'Echo cancelling on speakers': 'Annulation d’écho sur haut-parleurs',
  'Music-safe: your playing is never turned down while the others play, but a little echo may remain, especially on phone or laptop speakers. It learns your room in the first seconds the others play.':
    'Préserve la musique : votre jeu n’est jamais atténué quand les autres jouent, mais un peu d’écho peut rester, surtout sur les haut-parleurs d’un téléphone ou d’un ordinateur portable. Elle apprend votre pièce dans les premières secondes où les autres jouent.',
  'Standard: the browser’s echo cancelling. It removes echo reliably, but turns your playing down a little while the others play. Try Music-safe if your sustained notes sound cut for the others.':
    'Standard : l’annulation d’écho du navigateur. Elle retire l’écho de façon fiable, mais atténue un peu votre jeu quand les autres jouent. Essayez Préserve la musique si vos notes tenues paraissent coupées chez les autres.',
  'Either way, a backing track playing here is always taken out of your microphone.':
    'Dans les deux cas, une piste d’accompagnement jouée ici est toujours retirée de votre micro.',
  'Voice only always uses the browser’s echo cancelling.':
    'Voix seule utilise toujours l’annulation d’écho du navigateur.',
  'Others’ notes wait for their sound': 'Les notes des autres attendent leur son',
  'MIDI notes travel faster than the sound of a microphone. On: the others’ notes are held back until their microphone sound arrives, so their piano, their voice and their instrument are heard together. Off: their notes play the moment they arrive, a little before the rest of their sound.':
    'Les notes MIDI voyagent plus vite que le son d’un micro. Activé : les notes des autres sont retenues jusqu’à l’arrivée du son de leur micro, pour entendre ensemble leur piano, leur voix et leur instrument. Désactivé : leurs notes sont jouées dès leur arrivée, un peu avant le reste de leur son.',
  'Microphone sends': 'Le micro envoie',
  'Untouched sound, for an acoustic instrument and the voice.': 'Son intact, pour un instrument acoustique et la voix.',
  'The browser’s speech processing: removes noise and echo, and part of the music.':
    'Le traitement de la parole du navigateur : retire le bruit et l’écho, et une partie de la musique.',
  'Voice only during MIDI': 'Voix seule pendant le MIDI',
  'Echo cancelling runs now': 'L’annulation d’écho fonctionne en ce moment',
  'echo cancelled': 'écho annulé',
  'The speakers’ sound is taken out of the microphone, so the others do not hear themselves.':
    'Le son des haut-parleurs est retiré du micro, pour que les autres ne s’entendent pas eux-mêmes.',
  'Nothing reaches the microphone: nothing is taken out.': 'Rien n’atteint le micro : rien n’est retiré.',
  'Standard: the browser’s, removes echo reliably but turns the playing here down a little while the others play. Music-safe (the default on phones, tablets and in Safari): never turns the playing down, may leave a little echo on small speakers. A backing track is always taken out.':
    'Standard : celle du navigateur, retire l’écho de façon fiable mais atténue un peu le jeu ici quand les autres jouent. Préserve la musique (par défaut sur téléphone, tablette et dans Safari) : n’atténue jamais le jeu, peut laisser un peu d’écho sur de petits haut-parleurs. Une piste d’accompagnement est toujours retirée.',
  'Others’ notes on': 'Notes des autres sur',
  'Notes wait for sound': 'Notes calées sur le son',
  'their notes wait {ms} ms': 'leurs notes attendent {ms} ms',
  'Wearing headphones?': 'Vous portez un casque ?',
  Yes: 'Oui',
  'No, speakers': 'Non, haut-parleurs',
  'Studio sound: nothing processed, the lowest delay.': 'Son studio : aucun traitement, le délai le plus court.',
  'The others’ sound is taken out of your microphone, so they never hear themselves.':
    'Le son des autres est retiré de votre micro : ils ne s’entendent jamais eux-mêmes.',
  'Speech processing, for talking in a noisy room (it takes part of the music out).':
    'Traitement de la parole, pour parler dans une pièce bruyante (il retire une partie de la musique).',
  'Chosen for every output (Settings → Sound).': 'Choisi pour toutes les sorties (Réglages → Son).',
  'Guessed: browsers do not say whether it is headphones. Choose to be sure.':
    'Deviné : les navigateurs ne disent pas s’il s’agit d’un casque. Choisissez pour en être sûr.',
  'For this visit only: this browser does not say whether headphones are plugged in.':
    'Pour cette visite seulement : ce navigateur ne dit pas si un casque est branché.',
  'as you said': 'comme vous l’avez dit',
  'Remembered for {name}.': 'Retenu pour {name}.',
  'Guessed from its name ({name}): browsers do not say whether it is headphones. Choose to be sure.':
    'Deviné d’après son nom ({name}) : les navigateurs ne disent pas s’il s’agit d’un casque. Choisissez pour en être sûr.',
  'More in Settings': 'Plus dans les réglages',
  voice: 'voix',
  'Sound: {mode}': 'Son : {mode}',
  speakers: 'haut-parleurs',
  'Tap to change': 'Touchez pour changer',
  'Automatic level (on speakers)': 'Niveau automatique (sur haut-parleurs)',
  'As said for this output, else guessed from its name (browsers do not tell).':
    'Comme indiqué pour cette sortie, sinon deviné d’après son nom (les navigateurs ne le disent pas).',
  'Before the track starts: one bar of clicks at the metronome’s tempo ({beats} beats at {bpm} BPM)':
    'Avant que la piste démarre : une mesure de clics au tempo du métronome ({beats} temps à {bpm} BPM)',
  'Count-in': 'Décompte',
  Metronome: 'Métronome',
  Tuner: 'Accordeur',
  'Music tools': 'Outils musicaux',
  'in use': 'en cours',
  'Hide the music tools': 'Masquer les outils musicaux',
  'Quarter notes': 'Noires',
  'Eighth notes': 'Croches',
  Triplets: 'Triolets',
  'Sixteenth notes': 'Doubles croches',
  'Stop the metronome': 'Arrêter le métronome',
  'Start the metronome': 'Lancer le métronome',
  'Start the metronome: it plays for everyone, in time': 'Lancer le métronome : il joue pour tout le monde, en rythme',
  'Tempo, beats per minute': 'Tempo, en battements par minute',
  'Tap a few times in the tempo you want': 'Tapez quelques fois au tempo voulu',
  Tap: 'Taper',
  'Beats in a bar': 'Temps par mesure',
  Beats: 'Temps',
  'Clicks per beat': 'Clics par temps',
  'The first beat of each bar sounds higher': 'Le premier temps de chaque mesure sonne plus aigu',
  Accent: 'Accent',
  'Who plays along hears it on time; the others hear it a little later, in time with them. Choose them here; otherwise it is whoever starts it.':
    'Qui joue avec l’entend à l’heure ; les autres l’entendent un peu plus tard, en rythme avec cette personne. Choisissez-la ici ; sinon, c’est la personne qui le lance.',
  'Metronome volume, on this device only': 'Volume du métronome, sur cet appareil seulement',
  'Cents off the note': 'Écart à la note, en cents',
  'Play or sing a note': 'Jouez ou chantez une note',
  'The pitch of A4 your ensemble tunes to': 'La hauteur du la de référence de votre ensemble',
  'Reference pitch of A4': 'Hauteur de référence du la',
  Music: 'Musique',
  'Listening…': 'Écoute…',
  'Two short sounds from your speakers: if your microphone hears them, you are on speakers. Takes 2 seconds.':
    'Deux sons brefs dans vos haut-parleurs : si votre micro les entend, vous êtes sur haut-parleurs. Cela prend 2 secondes.',
  'Playing two short sounds…': 'Deux sons brefs…',
  'Speakers: your microphone hears them, so their sound is taken out of it.':
    'Haut-parleurs : votre micro les entend, leur son en est donc retiré.',
  'Round trip {ms} ms.': 'Aller-retour {ms} ms.',
  'Headphones: nothing reaches your microphone, so nothing is processed.':
    'Casque : rien n’atteint votre micro, donc rien n’est traité.',
  'On speakers after all? Turn them up and check again.':
    'Vous êtes sur haut-parleurs ? Montez le volume et refaites le test.',
  'Bluetooth headphones can add a fifth of a second: to measure theirs, hold one earcup against your microphone and press Measure.':
    'Un casque Bluetooth peut ajouter un cinquième de seconde : pour mesurer le vôtre, tenez un écouteur contre votre micro et appuyez sur Mesurer.',
  Measure: 'Mesurer',
  'Headphones: {ms} ms more than the browser says. What the others play in time with you now waits for it.':
    'Casque : {ms} ms de plus que ce qu’indique le navigateur. Ce que les autres jouent en rythme avec vous en tient compte désormais.',
  'Headphones: no more delay than the browser says.': 'Casque : pas plus de délai que ce qu’indique le navigateur.',
  'Still nothing: hold the earcup closer to the microphone, turn the volume up, and try again.':
    'Toujours rien : rapprochez l’écouteur du micro, montez le volume et réessayez.',
  'The microphone could not be opened for the check.': 'Le micro n’a pas pu être ouvert pour le test.',
  Lesson: 'Cours',
  'The host has locked recording.': 'L’hôte a verrouillé l’enregistrement.',
  'This browser cannot record.': 'Ce navigateur ne peut pas enregistrer.',
  'Little space left on this device: the recording may stop early.':
    'Peu d’espace libre sur cet appareil : l’enregistrement pourrait s’arrêter plus tôt.',
  'You started recording. Everyone is told.': 'Vous enregistrez. Tout le monde en est informé.',
  'The recording could not start.': 'L’enregistrement n’a pas pu démarrer.',
  'Storage ran out: the recording was kept up to that point.':
    'Plus d’espace de stockage : l’enregistrement a été gardé jusque-là.',
  '{name} started recording.': '{name} a commencé à enregistrer.',
  '{name} stopped recording.': '{name} a arrêté d’enregistrer.',
  "{name}'s screen": 'Écran de {name}',
  'Stop recording and save the file': 'Arrêter l’enregistrement et sauvegarder le fichier',
  'Saving…': 'Sauvegarde…',
  'Recorded on their device': 'Enregistré sur son appareil',
  '{name} is recording': '{name} enregistre',
  '{names} are recording': '{names} enregistrent',
  'Record the lesson': 'Enregistrer le cours',
  'Everyone you see and hear, as on your screen, saved as a video on this device when you stop. Everyone is told.':
    'Tous ceux que vous voyez et entendez, comme sur votre écran, sauvegardés en vidéo sur cet appareil à l’arrêt. Tout le monde en est informé.',
  Picture: 'Image',
  'About 1.2 GB an hour': 'Environ 1,2 Go par heure',
  'About 2.3 GB an hour': 'Environ 2,3 Go par heure',
  'Each person’s sound in its own file too': 'Aussi le son de chacun dans son propre fichier',
  'For editing later: one sound file per person, besides the video.':
    'Pour un montage ultérieur : un fichier son par personne, en plus de la vidéo.',
  'Start recording': 'Démarrer l’enregistrement',
  'Stop and save': 'Arrêter et sauvegarder',
  'A recording was interrupted': 'Un enregistrement a été interrompu',
  '{when}, {length}: everything up to the last second was kept.':
    '{when}, {length} : tout a été gardé jusqu’à la dernière seconde.',
  Save: 'Enregistrer',
  'Save it': 'Le sauvegarder',
  Recording: 'Enregistrement',
  'The last ones stay on this device for up to two weeks, in case a file needs saving again:':
    'Les derniers restent sur cet appareil jusqu’à deux semaines, au cas où un fichier serait à sauvegarder de nouveau :',
  'There is no room left on this device. Free some space, then record again.':
    'Il n’y a plus de place sur cet appareil. Libérez de l’espace, puis enregistrez de nouveau.',
  'This recording is gone: the browser has deleted it': 'Cet enregistrement est perdu : le navigateur l’a supprimé',
  'When a disk is full, browsers may delete what sites keep on it, all at once. Free some space (a few GB), then record again.':
    'Quand un disque est plein, les navigateurs peuvent supprimer d’un coup tout ce que les sites y gardent. Libérez de l’espace (quelques Go), puis enregistrez de nouveau.',
  '1 sound file': '1 fichier son',
  '{n} sound files': '{n} fichiers son',
  interrupted: 'interrompu',
  'Save again': 'Sauvegarder de nouveau',
  Delete: 'Supprimer',
  Record: 'Enregistrer',
  'Recording · {time}': 'Enregistrement · {time}',
  'Saved on this device': 'Sauvegardé sur cet appareil',
  '{name} holds the shared controls': '{name} garde les commandes partagées',
  'The host': 'L’hôte',
  'Everyone can use the shared controls again': 'Tout le monde peut de nouveau utiliser les commandes partagées',
  'The track, the metronome and recording.': 'La piste, le métronome et l’enregistrement.',
  '{name} holds the shared controls.': '{name} garde les commandes partagées.',
  'Only I control the shared tools': 'Je suis seul à contrôler les outils partagés',
  'The backing track, the metronome, recording, and the others’ sound settings. Everyone keeps their own microphone, camera and volume. Released if you leave.':
    'La piste d’accompagnement, le métronome, l’enregistrement et les réglages de son des autres. Chacun garde son micro, sa caméra et son volume. Libéré si vous partez.',
  '{name} opened this room and holds the shared controls: the track, the metronome and recording.':
    '{name} a ouvert cette salle et garde les commandes partagées : la piste, le métronome et l’enregistrement.',
  '{name} opened this room.': '{name} a ouvert cette salle.',
  'The host decides who can join while holding the controls.':
    'L’hôte décide qui peut entrer tant qu’il garde les commandes.',
  'Scores can be up to 60 MB.': 'Les partitions peuvent faire jusqu’à 60 Mo.',
  'Not a score': 'Pas une partition',
  'Choose a PDF, or a photo of the page.': 'Choisissez un PDF, ou une photo de la page.',
  annotated: 'annotée',
  '{name} closed the score': '{name} a fermé la partition',
  '{name} shared a score: {file}': '{name} a partagé une partition : {file}',
  Score: 'Partition',
  'Score: {name}': 'Partition : {name}',
  'Score tools': 'Outils de la partition',
  'Previous page': 'Page précédente',
  '{n} of {total}': '{n} sur {total}',
  'Delete {name}': 'Supprimer {name}',
  'Save {name}': 'Enregistrer {name}',
  'Save {name} again': 'Sauvegarder {name} de nouveau',
  'Next page': 'Page suivante',
  'Go to page': 'Aller à la page',
  'Scroll and zoom': 'Défiler et zoomer',
  Pen: 'Stylo',
  Highlighter: 'Surligneur',
  Text: 'Texte',
  Eraser: 'Gomme',
  'Ink colour': 'Couleur de l’encre',
  Red: 'Rouge',
  Blue: 'Bleu',
  Green: 'Vert',
  Orange: 'Orange',
  Purple: 'Violet',
  Black: 'Noir',
  Undo: 'Annuler',
  Redo: 'Rétablir',
  'Zoom out': 'Zoom arrière',
  'Zoom in': 'Zoom avant',
  'The whole page': 'La page entière',
  'Save with the annotations (PDF)': 'Sauvegarder avec les annotations (PDF)',
  'Close the score for everyone': 'Fermer la partition pour tout le monde',
  'Hide the score': 'Masquer la partition',
  'This PDF asks for a password. Save a copy without it (print it to a PDF), and open that.':
    'Ce PDF demande un mot de passe. Enregistrez-en une copie sans mot de passe (imprimez-le en PDF), puis ouvrez-la.',
  'This file could not be opened.': 'Ce fichier n’a pas pu être ouvert.',
  'This page could not be shown.': 'Cette page n’a pas pu être affichée.',
  'Receiving {name}… {pct}%': 'Réception de {name}… {pct} %',
  'Opening {name}…': 'Ouverture de {name}…',
  'Type, then Enter': 'Tapez, puis Entrée',
  'Back to scrolling': 'Revenir au défilement',
  'Camera on or off': 'Allumer ou couper la caméra',
  'In the lesson': 'Pendant le cours',
  'Keyboard shortcuts': 'Raccourcis clavier',
  'M mutes, V turns the camera off, Space plays the track, T starts the metronome… Press ? in the lesson for all of them.':
    'M coupe le micro, V la caméra, Espace lance la piste, T le métronome… Appuyez sur ? pendant le cours pour les voir tous.',
  'Microphone on or off': 'Allumer ou couper le micro',
  'On the score': 'Sur la partition',
  'Play or pause the backing track': 'Lancer ou mettre en pause la piste',
  Playing: 'Jouer',
  'Previous or next page': 'Page précédente ou suivante',
  'Show the shortcuts': 'Voir les raccourcis',
  Space: 'Espace',
  'Start or stop the metronome': 'Lancer ou arrêter le métronome',
  'These shortcuts': 'Ces raccourcis',
  'While the computer keyboard plays the on-screen piano, its letters and Space are notes and the pedal.':
    'Quand le clavier de l’ordinateur joue du piano à l’écran, ses lettres et Espace sont des notes et la pédale.',
  'Share a screen': 'Partager un écran',
  'Stop sharing the screen': 'Arrêter le partage d’écran',
  'A window, a tab with its sound, or everything': 'Une fenêtre, un onglet avec son audio, ou tout l’écran',
  'A phone as a camera': 'Un téléphone comme caméra',
  'Allow the camera when asked.': 'Autorisez la caméra quand c’est demandé.',
  'Connecting to {name}’s lesson…': 'Connexion au cours de {name}…',
  'Four phones at most: take one away to add another.':
    'Quatre téléphones au plus : retirez-en un pour en ajouter un autre.',
  'Live: a camera of {name}': 'En direct : une caméra de {name}',
  'More cameras': 'Plus de caméras',
  'On the hands, the bow, the pedals': 'Sur les mains, l’archet, les pédales',
  'On your hands, the bow, the pedals: scan this with your phone’s camera and set it where it sees best. It joins as your camera, with no sound. Everyone sees it next to you.':
    'Sur vos mains, l’archet, les pédales : scannez ce code avec l’appareil photo du téléphone et posez-le là où il voit le mieux. Il rejoint le cours comme votre caméra, sans son. Tout le monde le voit à côté de vous.',
  'Open the camera app on the phone and point it at the code.':
    'Ouvrez l’appareil photo du téléphone et visez le code.',
  'Or a second camera on this computer…': 'Ou une deuxième caméra sur cet ordinateur…',
  'Phone {n}': 'Téléphone {n}',
  'Prop the phone up. Keep it plugged in for a long lesson.': 'Calez le téléphone. Branchez-le pour un long cours.',
  'Show the keys from above, your hands or your feet next to your face. The others see all of them.':
    'Montrez le clavier vu d’en haut, vos mains ou vos pieds à côté de votre visage. Les autres voient tout.',
  'Take away': 'Retirer',
  'The camera could not be opened': 'La caméra n’a pas pu être ouverte',
  'Your phone is connected as a camera': 'Votre téléphone est connecté comme caméra',
  phone: 'téléphone',
  '{name} added a camera': '{name} a ajouté une caméra',
  '{name} took this camera away': '{name} a retiré cette caméra',
  'Blur my background': 'Flouter mon arrière-plan',
  'Close the video for everyone': 'Fermer la vidéo pour tout le monde',
  'Done on this device; the first time takes a few seconds to load. It uses some battery.':
    'Fait sur cet appareil ; la première fois prend quelques secondes à charger. Cela consomme un peu de batterie.',
  'Electric piano': 'Piano électrique',
  'Empty the library': 'Vider la bibliothèque',
  'Five minutes left': 'Plus que cinq minutes',
  'Grand piano': 'Piano à queue',
  'Headphones are best: a browser cannot take YouTube’s sound out of the microphone.':
    'Le casque est préférable : un navigateur ne peut pas retirer le son de YouTube du micro.',
  'Hide the video': 'Masquer la vidéo',
  'Show the video': 'Afficher la vidéo',
  'Lesson length': 'Durée du cours',
  'Lesson time': 'Temps du cours',
  'Lesson timer': 'Minuteur du cours',
  'Library on this device': 'Bibliothèque sur cet appareil',
  'No end': 'Sans fin',
  'No score open. A PDF or a photo of the page: everyone sees it, and can write on it.':
    'Aucune partition ouverte. Un PDF ou une photo de la page : tout le monde la voit, et peut écrire dessus.',
  'The blur could not start: check the connection, or try an up-to-date Chrome, Edge or Firefox.':
    'Le flou n’a pas pu démarrer : vérifiez la connexion, ou essayez un Chrome, Edge ou Firefox à jour.',
  'Only for you, in the top bar: the time since the lesson started, or the time left, with a soft chime five minutes before the end.':
    'Pour vous seul, dans la barre du haut : le temps depuis le début du cours, ou le temps restant, avec un léger carillon cinq minutes avant la fin.',
  'Open a score': 'Ouvrir une partition',
  'Or a YouTube link, watched together in time': 'Ou un lien YouTube, regardé ensemble en même temps',
  Organ: 'Orgue',
  'Position in the video': 'Position dans la vidéo',
  Recent: 'Récents',
  'Show the lesson timer': 'Afficher le minuteur du cours',
  'Start again from now': 'Repartir de maintenant',
  Strings: 'Cordes',
  'The lesson ends at {time}.': 'Le cours se termine à {time}.',
  'The tracks and scores of your lessons will be kept here, to reopen with one tap. Never uploaded.':
    'Les pistes et partitions de vos cours seront gardées ici, pour les rouvrir d’un geste. Jamais envoyées en ligne.',
  'Time is up': 'C’est l’heure',
  'Time left in the lesson': 'Temps restant du cours',
  'You shared a YouTube video': 'Vous avez partagé une vidéo YouTube',
  'YouTube could not be reached from here.': 'YouTube n’est pas joignable d’ici.',
  'YouTube video': 'Vidéo YouTube',
  '{name} shared a YouTube video': '{name} a partagé une vidéo YouTube',
  '{n} file, {size}: the tracks and scores of your lessons, kept here to reopen with one tap. Never uploaded.':
    '{n} fichier, {size} : les pistes et partitions de vos cours, gardées ici pour les rouvrir d’un geste. Jamais envoyées en ligne.',
  '{n} files, {size}: the tracks and scores of your lessons, kept here to reopen with one tap. Never uploaded.':
    '{n} fichiers, {size} : les pistes et partitions de vos cours, gardées ici pour les rouvrir d’un geste. Jamais envoyées en ligne.',
  '{n} min': '{n} min',
  '{n} minutes: the lesson’s length.': '{n} minutes : la durée du cours.',
  'Piano, track, score, metronome and tuner': 'Piano, piste, partition, métronome et accordeur',
  'A YouTube video, watched together in time': 'Une vidéo YouTube, regardée ensemble en même temps',
  'On the built-in instrument, here and for the others. Your own instrument keeps its sound.':
    'Sur l’instrument intégré, ici et chez les autres. Votre propre instrument garde son son.',
  'Your playing sounds as': 'Votre jeu sonne comme',
  'The microphone could not be opened for the tuner.': 'Le micro n’a pas pu être ouvert pour l’accordeur.',
  'You stopped recording: {file} is saved on this device.':
    'Vous avez arrêté l’enregistrement : {file} est sauvegardé sur cet appareil.',
  'This recording was saved without its sound. Try again; if it happens again, try another browser.':
    'Cet enregistrement a été sauvegardé sans son. Réessayez ; si cela se reproduit, essayez un autre navigateur.',
  'Show fewer': 'Afficher moins',
  'Show all {n}': 'Afficher les {n}',
  'Studio sound: nothing processed, the lowest delay. Wired is best: Bluetooth adds some.':
    'Son studio : rien n’est traité, le délai le plus court. Filaire de préférence : le Bluetooth en ajoute.',
  'Your microphone is still on “Voice only”, for talking: it takes part of the music out. To play, answer the question.':
    'Votre micro est resté sur « Voix seulement », pour parler : une partie de la musique est retirée. Pour jouer, répondez à la question.',
  'Your background is not blurred': 'Votre arrière-plan n’est pas flouté',
  'This device could not keep up, and the lesson comes first.': 'Cet appareil ne suivait pas, et le cours passe avant.',
  'Turned off: this device could not keep up, and the lesson comes first.':
    'Désactivé : cet appareil ne suivait pas, et le cours passe avant.',
  'A phone or a tablet plays the lesson where it plays everything else: on your headphones as soon as they are connected.':
    'Un téléphone ou une tablette joue le cours là où il joue tout le reste : dans votre casque dès qu’il est connecté.',
  'This browser plays the lesson on your computer’s sound output, all of it on the same one: to use an audio interface or other headphones, choose it in your system’s sound settings (on a Mac: System Settings → Sound → Output). Chrome and Edge can choose it here.':
    'Ce navigateur joue tout le cours sur la sortie son de l’ordinateur, sur une seule et même sortie : pour utiliser une interface audio ou d’autres écouteurs, choisissez-la dans les réglages son du système (sur Mac : Réglages Système → Son → Sortie). Chrome et Edge permettent de la choisir ici.',
  'Measuring your speakers’ delay': 'Mesure du délai de vos haut-parleurs',
  'Two short sounds, once: so the others hear you in time with the track and the metronome.':
    'Deux sons brefs, une seule fois : pour que les autres vous entendent en mesure avec la piste et le métronome.',
  '{name} still sounds behind the clicks and the track here? Press + to play them later. Ahead? Press −. Kept for {name}.':
    '{name} sonne encore en retard sur les clics et la piste ici ? Appuyez sur + pour les jouer plus tard. En avance ? Appuyez sur −. Gardé pour {name}.',
  'Earlier here': 'Plus tôt ici',
  'Later here': 'Plus tard ici',
  'Set by ear: back to what was worked out': 'Réglé à l’oreille : revenir au calcul automatique',
  'It is the default on phones, tablets and in Safari: their own echo cancelling is made for telephone calls, and can take a piano out altogether.':
    'Par défaut sur téléphone, tablette et dans Safari : leur propre annulation d’écho est faite pour les appels et peut faire disparaître un piano.',
  'On phones, tablets and in Safari it is made for telephone calls, and can take a piano out altogether: Music-safe keeps it.':
    'Sur téléphone, tablette et dans Safari, elle est faite pour les appels et peut faire disparaître un piano : « Préserve la musique » le garde.',
  'sent as soon as someone joins': 'envoyé dès que quelqu’un arrive',
  'on your other device; whoever joins gets it too': 'sur votre autre appareil ; qui rejoindra l’aura aussi',
  'not sent': 'non envoyé',
  'This camera is stopped': 'Cette caméra est arrêtée',
  'Connected · sounds what the others play': 'Connecté · joue les notes des autres',
  '{name} is an observer: their microphone is theirs to set.':
    '{name} est là en observateur : son micro ne se règle que sur son appareil.',
  'Play with the computer keyboard: the letters of the middle row are the white keys, those above them the black ones, the first two of the bottom row change the octave, and Space is the pedal':
    'Jouer avec le clavier de l’ordinateur : les lettres de la rangée du milieu sont les touches blanches, celles au-dessus les noires, les deux premières de la rangée du bas changent d’octave et Espace est la pédale',
  'Lower keys': 'Touches plus graves',
  'Higher keys': 'Touches plus aiguës',
  'The screen could not be shared': 'L’écran n’a pas pu être partagé',
  'Try another window or tab. On a Mac, the browser needs the permission for it in the system settings.':
    'Essayez une autre fenêtre ou un autre onglet. Sur un Mac, le navigateur a besoin de l’autorisation dans les réglages du système.',
  'This device has no Bluetooth, or {browser} may not use it. A USB cable works as well.':
    'Cet appareil n’a pas de Bluetooth, ou {browser} n’a pas le droit de l’utiliser. Un câble USB fonctionne aussi.',
  'Not heard by {names}: it does not open on their device. An MP3 of up to 15 minutes plays everywhere.':
    '{names} n’entend pas la piste : elle ne s’ouvre pas sur cet appareil. Un MP3 de 15 minutes au plus se lit partout.',
  'Not heard by {names} yet: a part of the app could not be downloaded there. It is tried again by itself.':
    '{names} n’entend pas encore la piste : une partie de l’application n’a pas pu être téléchargée sur cet appareil. Nouvel essai automatique.',
  'Not seen by {names}: YouTube does not play the video there.':
    '{names} ne voit pas la vidéo : YouTube ne la lit pas là-bas.',
  'Still on its way to {names}.': 'Encore en route vers {names}.',
  '{name} does not hear you yet: their browser waits for a tap.':
    '{name} ne vous entend pas encore : son navigateur attend qu’on touche l’écran.',
  '{name} does not see you for now: the connection has room for the sound only.':
    '{name} ne vous voit pas pour l’instant : la connexion n’a de place que pour le son.',
  'Picture paused, to keep the sound whole': 'Image en pause, pour garder le son intact',
  'Not seen by {names}: it does not open on their device.':
    '{names} ne voit pas la partition : elle ne s’ouvre pas sur cet appareil.',
  'This is not the link of one YouTube video. Open the video there, then Share → Copy.':
    'Ce n’est pas le lien d’une vidéo YouTube. Ouvrez la vidéo sur YouTube, puis Partager → Copier.',
  'Not usable like this: the address starts with turn: or turns:, and has a username and a credential.':
    'Inutilisable ainsi : l’adresse commence par turn: ou turns:, avec un nom d’utilisateur et un mot de passe.',
  'This track is too long': 'Cette piste est trop longue',
  'It plays from memory: on this device, a track can be up to {n} minutes.':
    'Elle est lue depuis la mémoire : sur cet appareil, une piste peut durer jusqu’à {n} minutes.',
  'The score was closed, with what was written on it': 'La partition a été fermée, avec ce qui y était écrit',
  'The score could not be saved': 'La partition n’a pas pu être sauvegardée',
  'What was written is still here. Please try again.': 'Ce qui a été écrit est toujours là. Veuillez réessayer.',
  'from {time}': 'à partir de {time}',
  'If its file is not in your downloads, free some space, then save it again from Settings → Room.':
    'Si le fichier n’est pas dans vos téléchargements, libérez de l’espace, puis sauvegardez-le de nouveau dans Réglages → Salle.',
  'The recording stopped by itself': 'L’enregistrement s’est arrêté tout seul',
  'What was recorded until then is saved. You can start another one.':
    'Ce qui a été enregistré jusque-là est sauvegardé. Vous pouvez en démarrer un autre.',
  'Your recording is saved on this device': 'Votre enregistrement est sauvegardé sur cet appareil',
  'The recording could not be saved as a file': 'L’enregistrement n’a pas pu être sauvegardé dans un fichier',
  'It is still on this device: try again from Settings → Room.':
    'Il est toujours sur cet appareil : réessayez dans Réglages → Salle.',
  'An older recording was removed to make room for this one':
    'Un ancien enregistrement a été supprimé pour faire de la place à celui-ci',
  '{n} older recordings were removed to make room for this one':
    '{n} anciens enregistrements ont été supprimés pour faire de la place à celui-ci',
  'Only spare copies kept here are removed: the files you saved stay where they are.':
    'Seules les copies de secours gardées ici sont supprimées : les fichiers que vous avez sauvegardés restent où ils sont.',
  'The others do not hear you': 'Les autres ne vous entendent pas',
  'Your system has silenced the microphone: a call, another app, or a key that mutes it.':
    'Votre système a coupé le micro : un appel, une autre application, ou une touche qui le coupe.',
  'Stay muted': 'Laisser le micro coupé',
  'The check could not tell. Please choose yourself: headphones or speakers.':
    'Le test n’a pas pu trancher. Choisissez vous-même : casque ou haut-parleurs.',
  'No sound can be played for the check right now. Try again in a moment.':
    'Aucun son ne peut être joué pour le test en ce moment. Réessayez dans un instant.',
  'Save the score': 'Sauvegarder la partition',
  'With what was written on it, which is gone once everyone has left.':
    'Avec ce qui y a été écrit, qui disparaît quand tout le monde est parti.',
  'Its owner lets this video be played on YouTube only. Another one of the piece may work.':
    'Son propriétaire n’autorise la lecture de cette vidéo que sur YouTube. Une autre vidéo du morceau fonctionnera peut-être.',
  '{name} is no longer on this device': '{name} n’est plus sur cet appareil',
  'This video is no longer on YouTube, or it is private.': 'Cette vidéo n’est plus sur YouTube, ou elle est privée.',
  'This video cannot be played here.': 'Cette vidéo ne peut pas être lue ici.',
  'Tap the video to start it here.': 'Touchez la vidéo pour la lancer ici.',
  'The YouTube video is not in the recording, neither its picture nor its sound: browsers keep it apart.':
    'La vidéo YouTube n’est pas dans l’enregistrement, ni l’image ni le son : les navigateurs la tiennent à part.',
  'To go to another room, leave this one first.': 'Pour aller dans une autre salle, quittez d’abord celle-ci.',
  '{name} did not connect. It can be connected to one device at a time: disconnect it from the other one, or turn it off and on, then try again.':
    '{name} ne s’est pas connecté. Un instrument ne peut être connecté qu’à un seul appareil à la fois : déconnectez-le de l’autre, ou éteignez-le puis rallumez-le, et réessayez.',
  'Not now': 'Pas maintenant',
  'Not now: Settings, Room keeps it for you': 'Pas maintenant : il reste dans Réglages, Salle',
  'Delete it for good': 'Supprimer pour de bon',
  'The score was closed': 'La partition a été fermée',
  '{name} closed the score, with what was written on it': '{name} a fermé la partition, avec ce qui y était écrit',
  'The track was removed': 'La piste a été retirée',
  'The video was closed': 'La vidéo a été fermée',
  '{name} closed the video': '{name} a fermé la vidéo',
  '{name} was taken out of the library': '{name} a été retiré de la bibliothèque',
  'The library was emptied': 'La bibliothèque a été vidée',
  Keep: 'Garder',
  'The lesson timer started again': 'Le minuteur du cours est reparti de zéro',
  'Leave them outside': 'Laisser dehors',
  '{name} stays outside': '{name} reste dehors',
  '{file} cannot be read': '{file} est illisible',
  'Is it still where it was? A file kept online (iCloud, OneDrive, Google Drive) has to be downloaded to this device first.':
    'Est-il toujours au même endroit ? Un fichier gardé en ligne (iCloud, OneDrive, Google Drive) doit d’abord être téléchargé sur cet appareil.',
  'The others do not see you': 'Les autres ne vous voient pas',
  'Your system has stopped the camera: a call, or another app. The picture comes back by itself.':
    'Votre système a arrêté la caméra : un appel, ou une autre application. L’image revient d’elle-même.',
  'The files in the chat are gone once you leave.': 'Les fichiers de la discussion disparaissent dès que vous quittez.',
  'The chat and its files are gone once you leave.':
    'La discussion et ses fichiers disparaissent dès que vous quittez.',
  'What waits in the chat for whoever comes is not sent any more.':
    'Ce qui attend dans la discussion la prochaine personne ne sera plus envoyé.',
  'Do not send it': 'Ne pas l’envoyer',
  '{file} cannot be opened yet': '{file} ne peut pas encore être ouvert',
  'A part of the app could not be downloaded. Check the internet connection, or reload the page.':
    'Une partie de l’application n’a pas pu être téléchargée. Vérifiez la connexion Internet, ou rechargez la page.',
  'The emoji could not be loaded': 'Les émojis n’ont pas pu être chargés',
  'Nothing was recorded. Start another one, or try another browser.':
    'Rien n’a été enregistré. Relancez un enregistrement, ou essayez un autre navigateur.',
  'Not all of {names} is in their own file': 'Le fichier séparé de {names} est incomplet',
  'The browser stopped writing it. The recording of the lesson has all of it.':
    'Le navigateur a cessé de l’écrire. L’enregistrement du cours, lui, contient tout.',
  'The MIDI of this computer did not start. Close other music programs, then tap Refresh.':
    'Le MIDI de cet ordinateur n’a pas démarré. Fermez les autres logiciels de musique, puis touchez Actualiser.',
  'Reconnecting to {name}…': 'Reconnexion à {name}…',
  '{name} is connected again': 'La connexion avec {name} est rétablie',
  'Microphone on': 'Micro allumé',
  'Camera on': 'Caméra allumée',
  '{note}, in tune': '{note}, juste',
  '{note}, {n} cents too high': '{note}, trop haut de {n} cents',
  '{note}, {n} cents too low': '{note}, trop bas de {n} cents',
});
