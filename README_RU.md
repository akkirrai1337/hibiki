<div align="center">

  <img src="./docs/hibiki-round.svg" alt="hibiki icon" width="120" height="120"/>

  # hibiki

  [English](README.md) · **Русский** · [Українська](README_UK.md) · [Español](README_ES.md) · [Português (Brasil)](README_PT.md) · [Bahasa Indonesia](README_ID.md)

  **hibiki — аниме-клиент для поиска тайтлов, ведения личной библиотеки и просмотра серий с сохранением прогресса. Источники подключаются через внешние репозитории; приложение не хранит и не распространяет контент.**

  [![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

</div>

### 📚 Основные возможности

* Каталог аниме из выбранных источников с поиском, фильтрами и сортировкой
* Источники подключаются как расширения Aniyomi из внешних репозиториев; YummyAnime встроен в приложение
* Подробные страницы тайтлов: описание, жанры, франшиза по годам и похожие аниме
* Выбор серии и озвучки, настройка качества и скорости воспроизведения
* Встроенный плеер с поддержкой HLS, DASH и MP4, автопереходом, пропуском опенинга/эндинга и улучшением картинки Anime4K
* Сохранение прогресса, продолжение просмотра, история, статистика и достижения
* Локальная библиотека: смотрю, в планах, просмотрено, брошено, отложено и избранное
* Отправка статусов и прогресса в AniList, MyAnimeList и Shikimori
* Уведомления о новых сериях
* Загрузка серий для офлайн-просмотра
* Синхронизация библиотеки и прогресса между устройствами в одной сети
* Настройка оформления, опциональный Discord Rich Presence
* Интерфейс на русском, английском, украинском, испанском, бразильском португальском и индонезийском

### 🖼️ Скриншоты

На скриншотах интерфейс на английском.

<div align="center">

<h4>ПК</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/desktop-home.jpg" alt="Главная — ПК" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-details.jpg" alt="Страница тайтла — ПК" width="400"/></td>
  </tr>
  <tr>
    <td><img src="./docs/screenshots/desktop-catalog.jpg" alt="Каталог — ПК" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-library.jpg" alt="Библиотека — ПК" width="400"/></td>
  </tr>
</table>

<h4>Android</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-home.jpg" alt="Главная — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-details.jpg" alt="Страница тайтла — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-library.jpg" alt="Библиотека — Android" width="250"/></td>
  </tr>
</table>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-catalog.jpg" alt="Каталог — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-profile.jpg" alt="Профиль — Android" width="250"/></td>
  </tr>
</table>

</div>

### 📥 Установка

Скачать можно на странице [Releases](https://github.com/akkirrai1337/hibiki/releases), либо:

* **Windows**: запустите `hibiki-v…-setup.exe`.
* **Android**: установите `hibiki-v….apk`.
* **macOS** и **Linux**, одной командой:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/akkirrai1337/hibiki/main/scripts/install.sh | sh
  ```

  Скрипт сам выберет сборку под вашу систему (macOS Apple Silicon или Intel, Linux x64), сверит её с контрольной суммой релиза и установит: `hibiki.app` в `/Applications` либо AppImage как `~/.local/bin/hibiki` с записью в меню. Для AppImage на Linux нужен FUSE 2 (`sudo apt install libfuse2` в Debian/Ubuntu).

  **macOS и Gatekeeper.** Приложение не подписано сертификатом Apple Developer, поэтому скачанную в браузере копию система блокирует при первом запуске. Установка командой выше этого избегает. Если вы поставили из `.dmg`: перетащите приложение в «Программы» и один раз выполните `xattr -cr /Applications/hibiki.app` (или в macOS 15 разрешите запуск в «Системные настройки → Конфиденциальность и безопасность» кнопкой «Всё равно открыть»).

Обновления предлагаются внутри приложения. На Windows запускается новый установщик, на macOS и Linux приложение подменяет себя само и перезапускается (если оно лежит в папке, куда вы не можете писать, откроется страница релиза).

### 🎬 Credits

- [Anikku](https://github.com/komikku-app/anikku) и [Yuzono anime-extensions](https://github.com/yuzono/anime-extensions): API расширений Aniyomi и код совместимости, используются по лицензии Apache-2.0.

### 💬 Связь

По вопросам, предложениям или баг-репортам можно написать мне в Discord: `akkirrai`

### 📄 Лицензия

hibiki распространяется под лицензией [GNU General Public License v3.0](LICENSE).

### ⚖️ DMCA Disclaimer

Разработчик этого приложения не аффилирован с контентом, доступным в приложении, и не хранит и не распространяет этот контент. Приложение следует рассматривать как веб-браузер: всё содержимое, доступное через него, свободно доступно в интернете. Все запросы на удаление контента по DMCA следует направлять владельцам сайта, на котором этот контент размещён.
