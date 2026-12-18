<div align="center">

  <img src="./docs/hibiki-round.svg" alt="Icône de hibiki" width="120" height="120"/>

  # hibiki

  [English](README.md) · [Русский](README_RU.md) · [Українська](README_UK.md) · [Español](README_ES.md) · [Português (Brasil)](README_PT.md) · [Bahasa Indonesia](README_ID.md) · **Français**

  **hibiki est un client d’anime pour parcourir les titres, gérer une bibliothèque personnelle et regarder des épisodes en gardant sa progression. Les sources se connectent par des dépôts externes ; l’application n’héberge et ne distribue aucun contenu.**

  [![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

</div>

### 📚 Fonctionnalités

* Parcourez les anime des sources de votre choix, avec recherche, filtres et tri
* Ajoutez des sources sous forme d’extensions Aniyomi depuis des dépôts externes ; YummyAnime (en russe) est intégrée
* Consultez la page de chaque titre : description, genres, franchise par année et anime similaires
* Choisissez l’épisode et le doublage, réglez la qualité et la vitesse de lecture
* Lecteur intégré compatible HLS, DASH et MP4, avec enchaînement des épisodes, saut des openings et endings et amélioration de l’image Anime4K
* Gardez votre progression, reprenez vos épisodes et consultez votre historique, vos statistiques et vos succès
* Organisez votre bibliothèque locale : en cours, à voir, terminés, abandonnés, en pause et favoris
* Tenez AniList, MyAnimeList et Shikimori à jour avec votre bibliothèque et votre progression
* Soyez prévenu des nouveaux épisodes
* Téléchargez des épisodes pour les regarder hors ligne
* Synchronisez la bibliothèque et la progression entre les appareils d’un même réseau
* Personnalisez l’apparence et activez, si vous le souhaitez, Discord Rich Presence
* Interface en français, anglais, russe, ukrainien, espagnol, portugais du Brésil et indonésien

### 🖼️ Captures d’écran

Les captures montrent l’interface en anglais.

<div align="center">

<h4>Ordinateur</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/desktop-home.jpg" alt="Accueil — Ordinateur" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-details.jpg" alt="Page d’un titre — Ordinateur" width="400"/></td>
  </tr>
  <tr>
    <td><img src="./docs/screenshots/desktop-catalog.jpg" alt="Catalogue — Ordinateur" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-library.jpg" alt="Bibliothèque — Ordinateur" width="400"/></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="./docs/screenshots/desktop-profile.jpg" alt="Profil — Ordinateur" width="400"/></td>
  </tr>
</table>

<h4>Android</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-home.jpg" alt="Accueil — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-details.jpg" alt="Page d’un titre — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-profile.jpg" alt="Profil — Android" width="250"/></td>
  </tr>
</table>

</div>

### 📥 Installation

Téléchargez l’application depuis la page [Releases](https://github.com/akkirrai1337/hibiki/releases), ou bien :

* **Windows** : lancez `hibiki-v…-setup.exe`.
* **Android** : installez `hibiki-v….apk`.
* **macOS** et **Linux**, en une commande :

  ```sh
  curl -fsSL https://raw.githubusercontent.com/akkirrai1337/hibiki/main/scripts/install.sh | sh
  ```

  Le script choisit la version adaptée à votre système (macOS Apple Silicon ou Intel, Linux x64), la vérifie avec la somme de contrôle de la publication et l’installe : `hibiki.app` dans `/Applications`, ou une AppImage en tant que `~/.local/bin/hibiki` avec une entrée dans le menu. Sous Linux, l’AppImage a besoin de FUSE 2 (`sudo apt install libfuse2` sous Debian/Ubuntu).

  **macOS et Gatekeeper.** L’application n’est pas signée avec un certificat Apple Developer : une copie téléchargée dans un navigateur est donc bloquée au premier lancement. L’installer avec la commande ci-dessus évite ce blocage. Si vous avez utilisé le `.dmg`, faites glisser l’application dans Applications, puis exécutez une fois `xattr -cr /Applications/hibiki.app` (ou, sous macOS 15, autorisez-la dans Réglages Système → Confidentialité et sécurité → « Ouvrir quand même »).

Les mises à jour sont proposées dans l’application. Sous Windows, elle lance le nouvel installateur ; sous macOS et Linux, elle se remplace elle-même et redémarre (si elle se trouve dans un dossier où vous ne pouvez pas écrire, elle ouvre la page de la publication).

### 🎬 Crédits

- [Anikku](https://github.com/komikku-app/anikku) et [Yuzono anime-extensions](https://github.com/yuzono/anime-extensions) : l’API d’extensions d’Aniyomi et le code de compatibilité, utilisés sous licence Apache-2.0.

### 💬 Contact

Pour toute question, suggestion ou signalement de bug, vous pouvez me contacter sur Discord : `akkirrai`

### 📄 Licence

hibiki est distribué sous la [GNU General Public License v3.0](LICENSE).

### ⚖️ Avertissement DMCA

Le développeur de cette application n’a aucun lien avec le contenu qui y est disponible, et ne stocke ni ne distribue aucun contenu. Cette application doit être considérée comme un navigateur web : tout le contenu que l’on peut y trouver est librement accessible sur Internet. Les demandes de retrait DMCA doivent être adressées aux propriétaires du site qui héberge le contenu.
