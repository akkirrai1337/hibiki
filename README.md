<div align="center">

  <img src="./docs/hibiki-round.svg" alt="hibiki icon" width="120" height="120"/>

  # hibiki

  **English** · [Русский](README_RU.md) · [Українська](README_UK.md) · [Español](README_ES.md) · [Português (Brasil)](README_PT.md) · [Bahasa Indonesia](README_ID.md)

  **hibiki is an anime client for browsing titles, managing a personal library, and watching episodes with saved progress. Sources are connected through external repositories; the app does not host or distribute content.**

  [![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

</div>

### 📚 Features

* Browse anime from your chosen sources, with search, filters, and sorting
* Add sources as Aniyomi extensions from external repositories; YummyAnime (Russian) is built in
* Explore title details: descriptions, genres, the franchise by year, and similar anime
* Choose episodes and voice-overs, and adjust playback quality and speed
* Built-in player with HLS, DASH, and MP4 support, autoplay, opening/ending skip, and Anime4K picture enhancement
* Save watch progress, resume episodes, and view your watch history, statistics, and achievements
* Organize your local library: watching, planned, completed, dropped, on hold, and favourites
* Keep AniList, MyAnimeList, and Shikimori up to date with your library and progress
* Get notified about new episodes
* Download episodes for offline viewing
* Sync your library and progress between devices on the same network
* Customize the appearance, and optionally enable Discord Rich Presence
* Interface in English, Russian, Ukrainian, Spanish, Brazilian Portuguese, and Indonesian

### 🖼️ Screenshots

Some of the screenshots show the Russian interface.

<div align="center">

<h4>Desktop</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/desktop-home.jpg" alt="Home screen — Desktop" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-details.jpg" alt="Title page — Desktop" width="400"/></td>
  </tr>
  <tr>
    <td><img src="./docs/screenshots/desktop-catalog.jpg" alt="Catalog — Desktop" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-library.jpg" alt="Library — Desktop" width="400"/></td>
  </tr>
</table>

<h4>Android</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-home.jpg" alt="Home screen — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-details.jpg" alt="Title page — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-library.jpg" alt="Library — Android" width="250"/></td>
  </tr>
</table>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-catalog.jpg" alt="Catalog — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-profile.jpg" alt="Profile — Android" width="250"/></td>
  </tr>
</table>

</div>

### 📥 Install

Download from the [Releases](https://github.com/akkirrai1337/hibiki/releases) page, or:

* **Windows**: run `hibiki-v…-setup.exe`.
* **Android**: install `hibiki-v….apk`.
* **macOS** and **Linux**, one command:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/akkirrai1337/hibiki/main/scripts/install.sh | sh
  ```

  It picks the build for your system (macOS Apple Silicon or Intel, Linux x64), checks it against the release's checksum and installs it: `hibiki.app` into `/Applications`, or an AppImage as `~/.local/bin/hibiki` with a menu entry. A Linux AppImage needs FUSE 2 (`sudo apt install libfuse2` on Debian/Ubuntu).

  **macOS and Gatekeeper.** The app is not signed with an Apple Developer certificate, so a copy you download in a browser is blocked on first launch. Installing with the command above avoids that. If you used the `.dmg` instead: drag the app to Applications, then run `xattr -cr /Applications/hibiki.app` once (or, on macOS 15, allow it in System Settings → Privacy & Security → "Open Anyway").

Updates are offered inside the app. On Windows it runs the new installer; on macOS and Linux it swaps the app itself and restarts (if the app sits somewhere you cannot write to, it opens the release page instead).

### 🎬 Credits

- [Anikku](https://github.com/komikku-app/anikku) and [Yuzono anime-extensions](https://github.com/yuzono/anime-extensions): the Aniyomi extension API and compatibility code, used under Apache-2.0.

### 💬 Contact

For questions, suggestions, or bug reports, you can contact me on Discord: `akkirrai`

### 📄 License

hibiki is licensed under the [GNU General Public License v3.0](LICENSE).

### ⚖️ DMCA Disclaimer

The developer of this application does not have any affiliation with the content available in the app and does not store or distribute any content. This application should be considered a web browser, and all content that can be found using this application is freely available on the Internet. All DMCA takedown requests should be sent to the owners of the website where the content is hosted.
