<div align="center">

  <img src="./docs/hibiki-round.svg" alt="hibiki icon" width="120" height="120"/>

  # hibiki

  [English](README.md) · [Русский](README_RU.md) · [Українська](README_UK.md) · [Español](README_ES.md) · [Português (Brasil)](README_PT.md) · **Bahasa Indonesia**

  **hibiki adalah klien anime untuk menjelajahi judul, mengelola pustaka pribadi, dan menonton episode dengan progres yang tersimpan. Sumber dihubungkan melalui repositori eksternal; aplikasi ini tidak menghosting atau mendistribusikan konten.**

  [![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

</div>

### 📚 Fitur

* Jelajahi anime dari sumber pilihanmu, dengan pencarian, filter, dan pengurutan
* Tambahkan sumber berupa ekstensi Aniyomi dari repositori eksternal; YummyAnime (bahasa Rusia) sudah tersedia bawaan
* Lihat detail judul: deskripsi, genre, waralaba per tahun, dan anime serupa
* Pilih episode dan sulih suara, serta atur kualitas dan kecepatan pemutaran
* Pemutar bawaan dengan dukungan HLS, DASH, dan MP4, putar otomatis, lewati opening/ending, dan peningkatan gambar Anime4K
* Simpan progres, lanjutkan episode, serta lihat riwayat, statistik, dan pencapaianmu
* Atur pustaka lokal: sedang ditonton, direncanakan, selesai, dihentikan, ditunda, dan favorit
* Perbarui AniList, MyAnimeList, dan Shikimori sesuai pustaka dan progresmu
* Dapatkan pemberitahuan episode baru
* Unduh episode untuk ditonton offline
* Sinkronkan pustaka dan progres antarperangkat di jaringan yang sama
* Sesuaikan tampilan, dan aktifkan Discord Rich Presence bila mau
* Antarmuka dalam bahasa Indonesia, Inggris, Rusia, Ukraina, Spanyol, dan Portugis Brasil

### 🖼️ Tangkapan layar

Beberapa tangkapan layar menampilkan antarmuka berbahasa Rusia.

<div align="center">

<h4>Desktop</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/desktop-home.jpg" alt="Beranda — Desktop" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-details.jpg" alt="Halaman judul — Desktop" width="400"/></td>
  </tr>
  <tr>
    <td><img src="./docs/screenshots/desktop-catalog.jpg" alt="Katalog — Desktop" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-library.jpg" alt="Pustaka — Desktop" width="400"/></td>
  </tr>
</table>

<h4>Android</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-home.jpg" alt="Beranda — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-details.jpg" alt="Halaman judul — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-library.jpg" alt="Pustaka — Android" width="250"/></td>
  </tr>
</table>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-catalog.jpg" alt="Katalog — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-profile.jpg" alt="Profil — Android" width="250"/></td>
  </tr>
</table>

</div>

### 📥 Instalasi

Unduh dari halaman [Releases](https://github.com/akkirrai1337/hibiki/releases), atau:

* **Windows**: jalankan `hibiki-v…-setup.exe`.
* **Android**: instal `hibiki-v….apk`.
* **macOS** dan **Linux**, dengan satu perintah:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/akkirrai1337/hibiki/main/scripts/install.sh | sh
  ```

  Skrip ini memilih build untuk sistemmu (macOS Apple Silicon atau Intel, Linux x64), mencocokkannya dengan checksum rilis, lalu menginstalnya: `hibiki.app` ke `/Applications`, atau AppImage sebagai `~/.local/bin/hibiki` dengan entri menu. AppImage di Linux memerlukan FUSE 2 (`sudo apt install libfuse2` di Debian/Ubuntu).

  **macOS dan Gatekeeper.** Aplikasi ini tidak ditandatangani dengan sertifikat Apple Developer, sehingga salinan yang diunduh lewat browser diblokir saat pertama kali dibuka. Menginstal dengan perintah di atas menghindari hal itu. Jika kamu memakai `.dmg`: seret aplikasi ke Applications, lalu jalankan `xattr -cr /Applications/hibiki.app` sekali (atau, di macOS 15, izinkan di System Settings → Privacy & Security → "Open Anyway").

Pembaruan ditawarkan di dalam aplikasi. Di Windows, penginstal baru dijalankan; di macOS dan Linux, aplikasi mengganti dirinya sendiri lalu memulai ulang (jika berada di folder yang tidak bisa kamu tulis, halaman rilis akan dibuka).

### 🎬 Kredit

- [Anikku](https://github.com/komikku-app/anikku) dan [Yuzono anime-extensions](https://github.com/yuzono/anime-extensions): API ekstensi Aniyomi dan kode kompatibilitas, digunakan di bawah lisensi Apache-2.0.

### 💬 Kontak

Untuk pertanyaan, saran, atau laporan bug, hubungi saya di Discord: `akkirrai`

### 📄 Lisensi

hibiki dilisensikan di bawah [GNU General Public License v3.0](LICENSE).

### ⚖️ Penafian DMCA

Pengembang aplikasi ini tidak memiliki afiliasi apa pun dengan konten yang tersedia di dalamnya, serta tidak menyimpan atau mendistribusikan konten apa pun. Aplikasi ini sebaiknya dianggap sebagai peramban web: semua konten yang dapat ditemukan dengannya tersedia bebas di internet. Semua permintaan penghapusan DMCA harus dikirim ke pemilik situs web tempat konten tersebut dihosting.
