# Extension La commune

L’extension associe Chrome, Edge ou Brave à un salon La commune pour ajouter des titres YouTube et des rediffusions Twitch, ou synchroniser Prime Video, Netflix et Disney+.

1. Décompresse l’archive. Dans les extensions du navigateur, active **Mode développeur**. Sur Chrome, la page s’appelle `chrome://extensions`. Sur Edge, utilise `edge://extensions`. Sur Brave, utilise `brave://extensions`.
2. Clique sur **Charger l’extension non empaquetée** et sélectionne le dossier contenant `manifest.json`.
3. Ouvre l’extension depuis la barre du navigateur et colle le lien d’invitation du salon ou son code à 12 caractères.
4. Sur YouTube, clique sur le **+** en haut à gauche d’une miniature ou de son aperçu pour ajouter la vidéo sans l’ouvrir. Le bouton **+ La commune** reste disponible sur une vidéo ouverte. Le panneau de l’extension permet aussi de déplacer et de retirer les entrées.

Une coche signale toute vidéo déjà présente dans la playlist du salon, quelle que soit sa provenance. Clique sur la coche pour retirer la vidéo. Un même titre YouTube est ajouté une seule fois.

La pastille **Déjà lancée dans ce salon** rappelle qu’une vidéo a déjà été lancée dans le salon associé. Elle apparaît sur la vidéo, sa miniature ou l’entrée de playlist de l’extension. Le bouton d’ajout reste disponible.

Chaque participant associe son extension au même salon. Les ajouts n’interrompent pas la lecture en cours. Les modifications de la playlist sont visibles dans le salon et dans l’extension. Lorsqu’on retire le titre en cours, le lecteur sélectionne le suivant s’il existe.

Les nouveaux titres sont marqués **Extension**, **Ajout dans le salon** ou **Playlist YouTube** selon leur provenance.

## Tri et filtres du salon

Depuis la version 1.8.0, ouvre **Tri et filtres**, choisis l’ordre de lecture et clique sur **Appliquer au salon**. Tu peux chercher un titre, une chaîne ou un pseudo, puis combiner les filtres par chaîne, participant, provenance, plateforme et état de lecture. Les chaînes apparaissent quand leur nom est disponible.

La sélection et l’ordre sont partagés avec les participants. Le lecteur continue la vidéo en cours et enchaîne les vidéos de la sélection. Les boutons de déplacement passent en ordre manuel. **Réinitialiser** réaffiche toute la playlist dans l’ordre manuel. Les vidéos masquées gardent leur coche sur YouTube.

Si l’hôte se réserve les commandes, les autres participants peuvent consulter les réglages. Si quelqu’un les modifie pendant ta saisie, clique sur **Actualiser** pour récupérer les réglages du salon avant de refaire ton choix.

## Prime Video, Netflix et Disney+

Chaque participant installe la version **1.9.0** ou une version plus récente, autorise l’accès au service vidéo et associe son extension au même salon. Lance la vidéo voulue, ouvre **LC** puis clique sur **Ajouter au salon**. Tu peux aussi coller le lien de lecture de l’épisode dans La commune. Sélectionne le titre dans la playlist, puis ouvre-le depuis le salon sur chaque navigateur.

Chacun lance le même titre depuis sa propre session. L’extension synchronise la lecture, la pause et la position avec le salon. Le lecteur du service conserve ses commandes de volume, de pistes audio et de sous-titres. Le chat reste disponible dans l’onglet La commune.

Clique sur **Épisode suivant** dans le lecteur. Dès que l’épisode est identifié, le salon le sélectionne et les lecteurs déjà synchronisés ouvrent son lien. Si une page a été entièrement rechargée ou si le salon affiche encore la saison, ouvre **LC** puis **Partager cet épisode** depuis le nouveau lecteur.

Sur Prime Video, si le lien d’épisode reste introuvable, le volet signale que le suivi est suspendu. Une personne clique sur **Partager cet épisode**. Les autres choisissent le même épisode puis cliquent sur **Je regarde cet épisode** pour reprendre à la position commune. Cette confirmation manuelle permet de garder le suivi lorsque l’adresse de la saison ne change pas.

Le volet propose aussi **Ouvrir le titre du salon** quand un lien est disponible. La synchronisation attend la fin des publicités détectées. Si le navigateur bloque le démarrage automatique, clique sur **Lancer la lecture synchronisée**. Échap ou un clic à côté referme le volet.

## Rediffusions Twitch

Sur une page de rediffusion Twitch (`twitch.tv/videos/…`), clique sur **Ajouter au salon** ou utilise **Ajouter la vidéo ouverte** dans le panneau de l’extension. Lance ensuite la rediffusion depuis la playlist de ton salon.

Pour synchroniser la vitesse dans le lecteur Twitch du salon, installez l’extension des deux côtés. Autorise son accès à Twitch si le navigateur te le demande, puis actualise le salon et utilise **Vitesse du salon**.

La version 1.7.1 utilise la position du lecteur natif pour réduire les recalages pendant la lecture accélérée. Après la mise à jour, actualise le salon pour appliquer le changement.

## Mettre à jour l’extension

Un **!** signale une nouvelle version sur l’icône de La commune et en haut de son panneau. L’extension vérifie la version disponible au démarrage du navigateur, environ chaque heure et à l’ouverture du panneau. Tu décides quand installer la mise à jour.

**Sur Windows 10 ou 11**, chaque participant peut activer les mises à jour en un clic.

1. Télécharge [l’assistant Windows](https://projection-commune.emmanuel-galland117.chatgpt.site/assistant-la-commune-windows.zip), extrais tout son ZIP et lance **Activer.cmd**. Choisis le dossier de l’extension déjà chargée. Si la détection échoue, indique le dossier qui contient son fichier `manifest.json`.
2. Confirme par **O**. L’assistant installe la dernière version. Recharge La commune une fois sur `brave://extensions`, `chrome://extensions` ou `edge://extensions`. Dans le panneau, **Tester l’assistant** permet de vérifier la connexion. Accepte l’autorisation facultative de communiquer avec une application native.
3. À la prochaine mise à jour, clique sur le **!** dans le panneau ou sur **Mettre à jour**. Le CMD s’ouvre et l’extension se recharge après confirmation de la version installée. Actualise les onglets du salon et de la vidéo.

Le dossier reste en place pour conserver le pseudo, l’association et les réglages. L’assistant lit les chemins locaux des extensions pendant son installation. Il est lié à l’identifiant du dossier sélectionné et ne reçoit ni ton pseudo ni le code du salon. Il conserve les sauvegardes sous `%LOCALAPPDATA%\LaCommune\MisesAJour`. Pour le retirer, lance **Desactiver.cmd** dans le dossier extrait de l’assistant.

**Sur les autres systèmes ou sans assistant**, choisis **Télécharger le ZIP**, extrais son contenu dans le dossier de l’extension déjà chargée et clique sur **Recharger après extraction**. Actualise ensuite les onglets de La commune et du service vidéo.
