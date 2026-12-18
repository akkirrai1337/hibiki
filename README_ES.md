<div align="center">

  <img src="./docs/hibiki-round.svg" alt="hibiki icon" width="120" height="120"/>

  # hibiki

  [English](README.md) · [Русский](README_RU.md) · [Українська](README_UK.md) · **Español** · [Português (Brasil)](README_PT.md) · [Bahasa Indonesia](README_ID.md)

  **hibiki es un cliente de anime para explorar títulos, llevar una biblioteca personal y ver episodios guardando el progreso. Las fuentes se conectan mediante repositorios externos; la aplicación no aloja ni distribuye contenido.**

  [![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

</div>

### 📚 Características

* Explora anime de las fuentes que elijas, con búsqueda, filtros y ordenación
* Añade fuentes como extensiones de Aniyomi desde repositorios externos; YummyAnime (en ruso) viene integrada
* Consulta los detalles de cada título: descripción, géneros, la franquicia por años y anime similares
* Elige episodio y doblaje, y ajusta la calidad y la velocidad de reproducción
* Reproductor integrado compatible con HLS, DASH y MP4, con reproducción automática, salto de opening/ending y mejora de imagen Anime4K
* Guarda el progreso, retoma episodios y consulta tu historial, estadísticas y logros
* Organiza tu biblioteca local: viendo, pendientes, completados, abandonados, en espera y favoritos
* Mantén AniList, MyAnimeList y Shikimori al día con tu biblioteca y tu progreso
* Recibe avisos de nuevos episodios
* Descarga episodios para verlos sin conexión
* Sincroniza la biblioteca y el progreso entre dispositivos de la misma red
* Personaliza el aspecto y activa, si quieres, Discord Rich Presence
* Interfaz en español, inglés, ruso, ucraniano, portugués de Brasil e indonesio

### 🖼️ Capturas de pantalla

Algunas capturas muestran la interfaz en ruso.

<div align="center">

<h4>Escritorio</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/desktop-home.jpg" alt="Inicio — Escritorio" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-details.jpg" alt="Página del título — Escritorio" width="400"/></td>
  </tr>
  <tr>
    <td><img src="./docs/screenshots/desktop-catalog.jpg" alt="Catálogo — Escritorio" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-library.jpg" alt="Biblioteca — Escritorio" width="400"/></td>
  </tr>
</table>

<h4>Android</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-home.jpg" alt="Inicio — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-details.jpg" alt="Página del título — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-library.jpg" alt="Biblioteca — Android" width="250"/></td>
  </tr>
</table>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-catalog.jpg" alt="Catálogo — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-profile.jpg" alt="Perfil — Android" width="250"/></td>
  </tr>
</table>

</div>

### 📥 Instalación

Descárgala desde la página de [Releases](https://github.com/akkirrai1337/hibiki/releases), o bien:

* **Windows**: ejecuta `hibiki-v…-setup.exe`.
* **Android**: instala `hibiki-v….apk`.
* **macOS** y **Linux**, con un solo comando:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/akkirrai1337/hibiki/main/scripts/install.sh | sh
  ```

  El script elige la versión para tu sistema (macOS Apple Silicon o Intel, Linux x64), la comprueba con la suma de verificación de la publicación y la instala: `hibiki.app` en `/Applications`, o una AppImage como `~/.local/bin/hibiki` con una entrada en el menú. En Linux, la AppImage necesita FUSE 2 (`sudo apt install libfuse2` en Debian/Ubuntu).

  **macOS y Gatekeeper.** La aplicación no está firmada con un certificado de Apple Developer, por lo que una copia descargada con el navegador se bloquea en el primer inicio. Instalarla con el comando anterior lo evita. Si usaste el `.dmg`: arrastra la aplicación a Aplicaciones y ejecuta una vez `xattr -cr /Applications/hibiki.app` (o, en macOS 15, permítela en Ajustes del Sistema → Privacidad y seguridad → «Abrir igualmente»).

Las actualizaciones se ofrecen dentro de la aplicación. En Windows se ejecuta el nuevo instalador; en macOS y Linux la aplicación se reemplaza a sí misma y se reinicia (si está en una carpeta en la que no puedes escribir, abre la página de la publicación).

### 🎬 Créditos

- [Anikku](https://github.com/komikku-app/anikku) y [Yuzono anime-extensions](https://github.com/yuzono/anime-extensions): la API de extensiones de Aniyomi y el código de compatibilidad, usados bajo la licencia Apache-2.0.

### 💬 Contacto

Para preguntas, sugerencias o informes de errores, puedes escribirme por Discord: `akkirrai`

### 📄 Licencia

hibiki se distribuye bajo la [GNU General Public License v3.0](LICENSE).

### ⚖️ Aviso sobre la DMCA

El desarrollador de esta aplicación no tiene ninguna afiliación con el contenido disponible en ella, y no almacena ni distribuye ningún contenido. Esta aplicación debe considerarse un navegador web: todo el contenido que se puede encontrar con ella está disponible libremente en Internet. Las solicitudes de retirada por DMCA deben enviarse a los propietarios del sitio web donde se aloja el contenido.
