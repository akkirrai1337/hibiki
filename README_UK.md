<div align="center">

  <img src="./docs/hibiki-round.svg" alt="hibiki icon" width="120" height="120"/>

  # hibiki

  [English](README.md) · [Русский](README_RU.md) · **Українська** · [Español](README_ES.md) · [Português (Brasil)](README_PT.md) · [Bahasa Indonesia](README_ID.md)

  **hibiki — аніме-клієнт для пошуку тайтлів, ведення особистої бібліотеки та перегляду серій зі збереженням прогресу. Джерела підключаються через зовнішні репозиторії; застосунок не зберігає і не розповсюджує контент.**

  [![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

</div>

### 📚 Основні можливості

* Каталог аніме з вибраних джерел із пошуком, фільтрами та сортуванням
* Джерела підключаються як розширення Aniyomi із зовнішніх репозиторіїв; YummyAnime (російською) вбудовано в застосунок
* Докладні сторінки тайтлів: опис, жанри, франшиза за роками та схожі аніме
* Вибір серії та озвучення, налаштування якості й швидкості відтворення
* Вбудований плеєр із підтримкою HLS, DASH і MP4, автопереходом, пропуском опенінгу/ендингу та покращенням картинки Anime4K
* Збереження прогресу, продовження перегляду, історія, статистика та досягнення
* Локальна бібліотека: дивлюся, заплановано, переглянуто, кинуто, відкладено та улюблене
* Надсилання статусів і прогресу до AniList, MyAnimeList і Shikimori
* Сповіщення про нові серії
* Завантаження серій для перегляду офлайн
* Синхронізація бібліотеки та прогресу між пристроями в одній мережі
* Налаштування оформлення, опціональний Discord Rich Presence
* Інтерфейс українською, англійською, російською, іспанською, бразильською португальською та індонезійською

### 🖼️ Скріншоти

На частині скріншотів інтерфейс російською.

<div align="center">

<h4>ПК</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/desktop-home.jpg" alt="Головна — ПК" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-details.jpg" alt="Сторінка тайтла — ПК" width="400"/></td>
  </tr>
  <tr>
    <td><img src="./docs/screenshots/desktop-catalog.jpg" alt="Каталог — ПК" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-library.jpg" alt="Бібліотека — ПК" width="400"/></td>
  </tr>
</table>

<h4>Android</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-home.jpg" alt="Головна — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-details.jpg" alt="Сторінка тайтла — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-library.jpg" alt="Бібліотека — Android" width="250"/></td>
  </tr>
</table>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-catalog.jpg" alt="Каталог — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-profile.jpg" alt="Профіль — Android" width="250"/></td>
  </tr>
</table>

</div>

### 📥 Встановлення

Завантажити можна на сторінці [Releases](https://github.com/akkirrai1337/hibiki/releases), або:

* **Windows**: запустіть `hibiki-v…-setup.exe`.
* **Android**: встановіть `hibiki-v….apk`.
* **macOS** і **Linux**, однією командою:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/akkirrai1337/hibiki/main/scripts/install.sh | sh
  ```

  Скрипт сам вибере збірку для вашої системи (macOS Apple Silicon або Intel, Linux x64), звірить її з контрольною сумою релізу та встановить: `hibiki.app` у `/Applications` або AppImage як `~/.local/bin/hibiki` із записом у меню. Для AppImage на Linux потрібен FUSE 2 (`sudo apt install libfuse2` у Debian/Ubuntu).

  **macOS і Gatekeeper.** Застосунок не підписано сертифікатом Apple Developer, тому копію, завантажену в браузері, система блокує під час першого запуску. Встановлення командою вище цього уникає. Якщо ви встановили з `.dmg`: перетягніть застосунок до «Програм» і один раз виконайте `xattr -cr /Applications/hibiki.app` (або в macOS 15 дозвольте запуск у «Системні параметри → Приватність і безпека» кнопкою «Усе одно відкрити»).

Оновлення пропонуються в самому застосунку. У Windows запускається новий інсталятор, у macOS і Linux застосунок замінює себе сам і перезапускається (якщо він лежить у теці, куди ви не можете писати, відкриється сторінка релізу).

### 🎬 Подяки

- [Anikku](https://github.com/komikku-app/anikku) і [Yuzono anime-extensions](https://github.com/yuzono/anime-extensions): API розширень Aniyomi та код сумісності, використовуються за ліцензією Apache-2.0.

### 💬 Зв'язок

Із запитаннями, пропозиціями чи звітами про помилки можна написати мені в Discord: `akkirrai`

### 📄 Ліцензія

hibiki розповсюджується за ліцензією [GNU General Public License v3.0](LICENSE).

### ⚖️ Відмова від відповідальності (DMCA)

Розробник цього застосунку не повʼязаний із контентом, доступним у застосунку, і не зберігає та не розповсюджує його. Застосунок слід розглядати як веббраузер: увесь вміст, який можна знайти через нього, вільно доступний в інтернеті. Усі запити на видалення контенту за DMCA слід надсилати власникам сайту, на якому цей контент розміщено.
