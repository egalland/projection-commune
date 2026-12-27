# La commune

Regardez la même vidéo à plusieurs dans un salon. Les participants partagent la lecture, la pause, la position et la vitesse, et peuvent discuter pendant la séance.

[Ouvrir La commune](https://projection-commune.emmanuel-galland117.chatgpt.site/)

## Créer un salon

1. Crée un salon et partage son lien d’invitation.
2. Ajoute un lien YouTube, Twitch, Prime Video, Netflix ou Disney+, ou importe une playlist YouTube. Tu peux aussi lire un fichier vidéo compatible ou partager un film avec VLC direct.
3. Clique sur le titre ou la miniature d’une vidéo dans la playlist pour la lancer dans le salon. Au clavier, sélectionne la vidéo puis appuie sur Entrée ou Espace. La vidéo en cours est mise en évidence et la suivante se lance dans l’ordre de la liste.

Le volume YouTube se règle pour chacun avec le curseur de son sous le lecteur, également accessible en plein écran. Le mode plein écran garde les commandes et les panneaux de playlist et de discussion à portée de souris. Chacun peut personnaliser les curseurs et les effets. Dans les réglages, **Voir mon style de curseur** affiche pour toi le style intégré ou le PNG choisi. **Partager mon curseur** contrôle sa visibilité pour les autres.

Quand YouTube fournit des chapitres, leurs repères et le titre du chapitre en cours apparaissent sur la barre du salon. Clique sur un repère ou choisis un chapitre dans la liste sous la barre pour y déplacer la lecture synchronisée. La liste donne accès à chaque chapitre, même quand les repères sont très proches.

## Trier et filtrer la playlist

Dans le salon, choisis l’ordre de lecture au-dessus de la liste. **Agrandir la playlist** lui donne toute la place du panneau de discussion. Le tri par titre ou chaîne tient compte des numéros d’épisode. Tu peux aussi classer les vidéos par date d’ajout, nombre de votes ou pseudo. Pour les anciennes playlists, l’ordre enregistré avant la mise à jour sert d’ordre d’ajout initial.

Ouvre **Filtres** pour chercher un titre, une chaîne ou un pseudo. Combine cette recherche avec la chaîne, le participant, la plateforme, la provenance et l’état de lecture. **Appliquer au salon** enregistre la sélection pour tous les participants et pour l’extension **1.8.0**. La chaîne apparaît quand elle est disponible. Les anciennes vidéos YouTube sont complétées à l’ouverture du salon.

La vidéo en cours continue. **À suivre** indique quelle vidéo sera lancée à la fin ou avec **Vidéo suivante**. Pour commencer au début de la sélection, utilise le bouton de lecture à côté de **Filtres**. Tu peux aussi choisir un titre dans la liste. Quand il ne reste plus de vidéo à enchaîner, le lecteur s’arrête.

Déplacer une vidéo passe en **Ordre manuel** et conserve les filtres. La croix à côté de **Filtres** réaffiche les vidéos masquées en gardant le tri. Les coches sur YouTube tiennent toujours compte de la playlist complète.

## Ajouter des vidéos depuis YouTube

1. [Télécharge l’extension pour Chrome, Edge ou Brave](https://projection-commune.emmanuel-galland117.chatgpt.site/extension-projection-commune.zip) et suis le [guide d’installation](extension/README.md).
2. Associe l’extension au salon avec son lien d’invitation ou son code.
3. Clique sur le **+** d’une miniature YouTube ou de son aperçu pour ajouter la vidéo sans l’ouvrir. Le bouton est également disponible sur la page de lecture.

Le bouton affiche une coche sur les vidéos déjà présentes, même ajoutées depuis le salon. Reclique sur la coche pour retirer une vidéo.

Depuis l’extension **1.6.0**, le badge **Déjà lancée dans ce salon** signale un titre YouTube qui a déjà démarré dans le salon associé. Il s’affiche même si la vidéo a été retirée de la playlist ou si la lecture a été interrompue en cours de route. Tu peux toujours la rajouter.

Les participants peuvent réordonner ou retirer des vidéos depuis le salon et depuis l’extension. Les nouveaux ajouts portent une étiquette **Extension**, **Ajout dans le salon** ou **Playlist YouTube**.

### Mise à jour en un clic sur Windows

Chaque participant peut [télécharger l’assistant Windows](https://projection-commune.emmanuel-galland117.chatgpt.site/assistant-la-commune-windows.zip), extraire son dossier et ouvrir **Activer.cmd** une fois. Choisis l’extension déjà chargée et confirme. L’assistant installe la dernière version dans le même dossier, y compris si tu utilisais une version antérieure à **1.10.0**. Recharge La commune dans les extensions du navigateur une première fois.

Ensuite, clique sur le **!** du panneau ou sur **Mettre à jour**. Autorise la communication avec l’assistant si le navigateur le demande. Le CMD vérifie le ZIP, sauvegarde les fichiers, applique la mise à jour puis l’extension se recharge. Actualise les onglets du salon et de la vidéo. Les mises à jour restent à ton initiative. Le [guide d’installation](extension/README.md) décrit le mode manuel et la désactivation.

Pour publier une nouvelle version, modifie `extension/manifest.json`, puis exécute `pwsh -File scripts/package-extension.ps1` avant la compilation du site. Inclus les deux ZIP et `public/extension-release.json` dans le même commit. Le programme Windows n’accepte que les fichiers et autorisations prévus dans `windows/LaCommune.cs`. Si leur liste change, mets aussi à jour l’assistant et préviens les utilisateurs de relancer **Activer.cmd**. L’assistant ne se remplace jamais lui-même.

## Regarder Prime Video, Netflix ou Disney+ ensemble

1. Installez tous l’extension **1.9.0** ou une version plus récente. Rechargez l’extension et les onglets du salon et du service vidéo, puis associez vos navigateurs au même salon.
2. Lance l’épisode voulu et clique sur **LC** puis **Ajouter au salon**. Tu peux aussi coller son lien de lecture dans le salon. Sur Netflix, utilise une adresse contenant `/watch/` et sur Disney+ une adresse contenant `/play/`. Sélectionne le titre dans la playlist.
3. Chacun ouvre le titre depuis le salon. Si le navigateur bloque le démarrage automatique, clique sur **Lancer la lecture synchronisée** dans **LC**. Lecture, pause et déplacements sont communs.

Chaque participant doit avoir accès au titre. Le service de streaming assure la diffusion et gère le son et les sous-titres de chacun.

### Passer à l’épisode suivant

Utilise **Épisode suivant** dans le lecteur. Quand l’extension identifie le nouvel épisode, le salon le sélectionne ou l’ajoute une seule fois. Les lecteurs déjà synchronisés suivent le nouveau lien. La position de l’ancien épisode reste attachée à celui-ci. Les onglets du catalogue restent en place.

Sur Prime Video, une adresse peut désigner toute la saison. Si **LC** propose de partager l’épisode en cours, vérifie son numéro et clique sur **Partager cet épisode**. Si le lecteur ne fournit aucun lien précis, le suivi se suspend. Une seule personne partage alors le nouvel épisode depuis **LC**. Les autres ouvrent le même épisode sur Prime Video et cliquent sur **Je regarde cet épisode**. Le salon reprend le suivi à la position partagée.

## Regarder un live ou une rediffusion Twitch

Colle le lien d’une chaîne Twitch pour suivre son direct, ou un lien `twitch.tv/videos/…` pour une rediffusion. Depuis une page de rediffusion Twitch, l’extension La commune **1.7.0** permet aussi de cliquer sur **Ajouter au salon**. La vidéo rejoint la playlist associée. Ce bouton apparaît sur les pages de rediffusion.

Les rediffusions disposent de la barre de lecture du salon avec lecture, pause et position partagées. Pour synchroniser la vitesse et la position à partir du lecteur Twitch, installez l’extension **1.7.1** sur chaque navigateur, autorisez son accès à Twitch, puis actualisez le salon. Le réglage **Vitesse du salon** va de 0,25× à 2×. Pour un direct, chaque lecteur suit le flux Twitch avec le délai de sa connexion.

Pendant un déplacement sur la barre, la position choisie reste affichée jusqu’à la réponse du salon. Les lecteurs reprennent ensuite à cette position, y compris pour un retour en arrière.

Sur une petite fenêtre, agrandis le lecteur ou utilise **Ouvrir sur Twitch**. Les liens YouTube Live de type `youtube.com/live/…` se collent dans le même champ et utilisent le lecteur YouTube.

## Lancer un effet au clic droit

Fais un clic droit dans le salon ou sur la zone vidéo. Règle **Quantité** de 1 à 500 et **Dispersion** de 10 à 300 % avec les curseurs ou en saisissant les valeurs. Les deux réglages sont mémorisés dans le navigateur et transmis au salon avec chaque effet.

À 100 %, les copies se répartissent sur une grande partie de l’écran, même pour une petite quantité. Diminue la dispersion pour les garder près du clic ou monte à 200 % et plus pour les faire sortir du cadre. La dispersion s’adapte aux dimensions de chaque écran. Les réglages de portée et d’intensité dans **Affichage sur mon écran** restent personnels.

- Dans **Émojis**, clique sur un motif pour le lancer à cet endroit.
- Dans **Image / GIF**, choisis un fichier, colle une image ou reprends l’image prête du calque. Vérifie l’aperçu, choisis **Éclat**, **Pluie**, **Envol** ou **Tourbillon**, puis clique sur **Lancer ici**. Le visuel reste disponible dans cet onglet tant que tu restes dans le salon. Les boutons à côté de l’aperçu permettent de le remplacer ou de le retirer.

Chaque image mesure **100 px de haut** et sa largeur suit les proportions d’origine. Les GIF conservent leur animation. Les images fixes PNG, JPEG, WebP et AVIF sont acceptées jusqu’à 25 Mo et réduites avant l’envoi. Les GIF sont limités à 12 Mo et 4 mégapixels. Chaque envoi réutilise un seul fichier pour toutes les copies. Le fichier partagé est temporaire et réservé au salon.

Avec le bouton **Effets**, tu peux aussi choisir l’emplacement après avoir préparé le visuel. Si tu combines plusieurs motifs, la quantité totale se répartit entre eux, avec au moins une copie de chacun. Pour masquer les effets sur ton écran, désactive **Voir les effets** dans les réglages.

## Dessiner dans le salon

Ouvre le **Calque** depuis la playlist. Tu peux dessiner sur toute la page, choisir une couleur avec la pipette et effacer des zones au passage de la gomme. Le crayon et la gomme désactivent la sélection de médias et de texte pendant le geste. Chacun peut masquer le calque pour lui-même. **Annuler** (Ctrl+Z ou ⌘Z) retire ton dernier coup de crayon ou de gomme. **Tout effacer** remet le calque partagé à zéro après confirmation.

Dépose une image, un GIF animé ou une vidéo sur le calque, ou ajoute un fichier depuis ses outils. Place le média dans l’aperçu privé, puis clique sur **Envoyer** pour l’afficher dans le salon. Tu peux aussi coller une capture d’écran avec **Ctrl+V** ou **⌘V**. Son aperçu est centré à la taille d’origine dans la limite de la fenêtre et réduit proportionnellement si elle déborde. Les captures suivent les mêmes limites et la même compression que les autres images.

Clique sur un média pour afficher ses poignées. Déplace-le, fais-le pivoter, étire sa largeur ou sa hauteur séparément, ou attrape le coin pour modifier les deux. Maintiens **Maj** au coin pour garder les proportions. Fais glisser les poignées d’inclinaison sur le haut et le côté du cadre pour tourner autour des axes horizontal et vertical. Tu peux aussi les utiliser au clavier avec les flèches. La croix retire l’élément. Les transformations des médias envoyés sont partagées en direct et leurs proportions tiennent compte de la taille de chaque fenêtre.

Sous une image ou un GIF, tu peux ajouter un texte de 240 caractères maximum. Le texte suit les rotations du média et s’ajuste à sa taille et à la longueur du message. Le réglage **Opacité de l’image** va de 0 à 100 %. Laisse la **Durée d’affichage en secondes** vide pour garder l’image jusqu’à son retrait. Saisis de 1 à 100 000 secondes pour qu’elle disparaisse automatiquement. Si tu modifies la durée d’une image déjà publiée, le compte à rebours repart avec la nouvelle valeur.

Les GIF gardent leur animation pendant leur affichage. Les vidéos temporaires acceptent les fichiers MP4, M4V et WebM jusqu’à 150 Mo si le navigateur peut les décoder. Sous l’aperçu, tu peux régler l’**Opacité de la vidéo** de 0 à 100 %, choisir **Sans son pour tout le salon**, activer **Lire en boucle** et écrire un **Texte sous la vidéo** de 240 caractères maximum qui suit ses rotations.

Clique sur une image ou une vidéo déjà envoyée pour rouvrir ses réglages. Le salon voit les changements d’opacité, de texte, d’inclinaison, de durée, de son ou de boucle au fur et à mesure. La vidéo continue de jouer quand tu modifies son opacité. Si tu désactives la boucle, la vidéo se termine à la fin du passage en cours. **Envoyer** publie un nouveau média préparé dans l’aperçu privé.

Clique à côté du menu d’une image ou d’une vidéo du calque pour le fermer. Clique à nouveau sur le média pour retrouver ses réglages en cours. Un média en préparation garde aussi sa position.

Une vidéo ordinaire se lance une fois par participant et disparaît à la fin. Une vidéo en boucle reste sur le calque jusqu’à son retrait ou pendant 24 heures au maximum.

Clique sur **Garder pour le clic droit** pour conserver une image et une vidéo dans ce navigateur pour ce salon, chacune avec ses réglages. Elles sont disponibles après un rechargement ou quand tu reviens dans le salon. Fais un clic droit à l’endroit voulu et choisis **Envoyer l’image prête** ou **Envoyer la vidéo prête** dans la palette d’effets. Les raccourcis sont privés. Pour remplacer un média gardé, garde un autre fichier du même type. Tu peux retirer chaque raccourci depuis le menu **Calque partagé**.

Dans **Calque partagé**, le volume et la sourdine personnels s’appliquent aux vidéos envoyées avec du son, y compris les suivantes. Si le navigateur demande une interaction, clique sur **Lire avec le son** ou **Lancer sans son**, selon le réglage de la vidéo et le tien.

## Jouer à Trait commun

Clique sur la manette **Trait commun** à côté du bouton **Calque** dans la playlist pour ouvrir le jeu. Chaque joueur clique sur **Rejoindre**. Dès que deux joueurs sont inscrits, l’un d’eux peut cliquer sur **Commencer la partie**. Les autres personnes peuvent regarder et rejoindre quand elles le souhaitent. À chaque manche, le dessinateur a 15 secondes pour choisir parmi les trois mots qui s’affichent sous le chronomètre. Les autres joueurs voient qui choisit. Si le temps expire, le premier mot est retenu. Le choix lance la minute de dessin et affiche les lettres à compléter aux autres joueurs, qui proposent un mot dans la discussion. Le dessinateur dispose de couleurs, de plusieurs épaisseurs de pinceau et de la gomme. Une réponse proche donne un indice personnel. Trouver vite rapporte jusqu’à 100 points, et chaque bonne réponse rapporte 25 points au dessinateur. Les scores restent visibles du hall d’attente au classement final et se mettent à jour au fil des réponses. Le mot est révélé à la fin de la manche.

Le jeu se superpose à la vidéo et au calque partagé. Les curseurs activés restent visibles au-dessus des dessins et des commandes, y compris en plein écran. Le pinceau du jeu prend la main dans la zone vidéo quand c’est ton tour de dessiner. Pendant que tu devines, tu peux continuer à utiliser les outils du calque. Après dix manches, le classement s’affiche. Clique sur **Rejouer** pour relancer une partie avec le salon, ou sur **Trait commun** pour fermer le jeu.

## Partager un film avec VLC direct

Sur le PC Windows qui partage, installe VLC, Node.js 22.18 ou supérieur, et FFmpeg avec libx264 et FFprobe accessibles dans le `PATH`. [Télécharge l’assistant VLC](https://projection-commune.emmanuel-galland117.chatgpt.site/assistant-vlc-windows.zip), lance **Lancer VLC direct.cmd**, puis ouvre **VLC direct** dans le salon et sélectionne tes fichiers.

Le fichier d’origine reste sur le PC hôte. Le navigateur invité reçoit le flux en 1080p par WebRTC. Chaque participant peut choisir sa piste audio et ses sous-titres, y compris les SRT externes et les pistes intégrées aux MKV. Les étapes détaillées figurent dans le [guide de l’assistant](companion/Lisez-moi.txt).

### Corriger une image HDR trop sombre

Sur le PC qui partage, ferme l’ancien assistant et lance la nouvelle version depuis un dossier décompressé. Saisis son code dans **VLC direct**. L’invité garde son navigateur. La conversion nécessite les filtres FFmpeg `zscale` et `tonemap`.

Dans **Image partagée**, laisse **Auto · filtre VLC sur le HDR**. Pour une vidéo HDR10 (PQ) ou HLG, l’assistant convertit le flux en SDR BT.709 et reprend la luminosité, le contraste, le gamma, la saturation et la teinte si le filtre d’ajustement est activé dans VLC. La mention **HDR corrigé** indique la conversion. Les vidéos SDR conservent leur rendu habituel.

Les réglages enregistrés dans `%APPDATA%\vlc\vlcrc` sont lus localement à la sélection. Après une modification, enregistre les réglages dans VLC et sélectionne à nouveau le film. Le rendu peut varier selon l’écran et la sortie vidéo de VLC. Les autres effets de VLC ne sont pas repris.

- **Filtre VLC sur HDR et SDR** applique aussi les réglages aux vidéos SDR.
- **HDR sans filtre VLC** conserve uniquement la conversion en SDR.
- **Forcer HDR10 + filtre VLC** sert aux fichiers PQ dont le HDR est mal signalé. Sélectionne-les séparément.
- **Image d’origine** désactive ces traitements et fonctionne aussi avec l’ancien assistant 1080p.

## Développement local

Le site utilise React, TypeScript et Vinext. Le Worker utilise Cloudflare D1 pour l’état des salons et R2 pour le partage de fichiers via le site. Utilise Node.js 22.13 ou supérieur avec npm.

```sh
npm run install:ci
npm run dev
```

En prévisualisation portable, le serveur démarre sur [localhost:5173](http://localhost:5173). Pour tester les salons sur une base D1 locale neuve, lance `npm run build` et applique dans l’ordre les fichiers SQL du dossier `drizzle/`. Remplace le chemin du fichier à chaque exécution.

```sh
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_nosy_madame_masque.sql
```

`npm start` lance la prévisualisation locale du Worker compilé. `npm run db:generate` génère une migration après un changement du schéma.

- [Interface et routes API](app/)
- [Logique de synchronisation des salons](lib/rooms.ts)
- [Schéma D1 et migrations](drizzle/)
- [Source de l’extension](extension/)
- [Assistant VLC Windows](companion/)
