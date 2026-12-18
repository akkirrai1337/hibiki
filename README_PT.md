<div align="center">

  <img src="./docs/hibiki-round.svg" alt="hibiki icon" width="120" height="120"/>

  # hibiki

  [English](README.md) · [Русский](README_RU.md) · [Українська](README_UK.md) · [Español](README_ES.md) · **Português (Brasil)** · [Bahasa Indonesia](README_ID.md)

  **hibiki é um cliente de anime para explorar títulos, manter uma biblioteca pessoal e assistir a episódios com o progresso salvo. As fontes são conectadas por repositórios externos; o aplicativo não hospeda nem distribui conteúdo.**

  [![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

</div>

### 📚 Recursos

* Explore animes das fontes que você escolher, com busca, filtros e ordenação
* Adicione fontes como extensões do Aniyomi a partir de repositórios externos; o YummyAnime (em russo) já vem integrado
* Veja os detalhes de cada título: descrição, gêneros, a franquia por ano e animes parecidos
* Escolha o episódio e a dublagem, e ajuste a qualidade e a velocidade de reprodução
* Player integrado com suporte a HLS, DASH e MP4, reprodução automática, pulo de abertura/encerramento e melhoria de imagem Anime4K
* Salve o progresso, retome episódios e veja seu histórico, estatísticas e conquistas
* Organize sua biblioteca local: assistindo, planejados, concluídos, abandonados, em espera e favoritos
* Mantenha AniList, MyAnimeList e Shikimori em dia com sua biblioteca e seu progresso
* Receba avisos de novos episódios
* Baixe episódios para assistir offline
* Sincronize a biblioteca e o progresso entre dispositivos na mesma rede
* Personalize a aparência e ative, se quiser, o Discord Rich Presence
* Interface em português do Brasil, inglês, russo, ucraniano, espanhol e indonésio

### 🖼️ Capturas de tela

Algumas capturas mostram a interface em russo.

<div align="center">

<h4>Computador</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/desktop-home.jpg" alt="Início — Computador" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-details.jpg" alt="Página do título — Computador" width="400"/></td>
  </tr>
  <tr>
    <td><img src="./docs/screenshots/desktop-catalog.jpg" alt="Catálogo — Computador" width="400"/></td>
    <td><img src="./docs/screenshots/desktop-library.jpg" alt="Biblioteca — Computador" width="400"/></td>
  </tr>
</table>

<h4>Android</h4>

<table>
  <tr>
    <td><img src="./docs/screenshots/android-home.jpg" alt="Início — Android" width="250"/></td>
    <td><img src="./docs/screenshots/android-details.jpg" alt="Página do título — Android" width="250"/></td>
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

### 📥 Instalação

Baixe na página de [Releases](https://github.com/akkirrai1337/hibiki/releases), ou:

* **Windows**: execute `hibiki-v…-setup.exe`.
* **Android**: instale `hibiki-v….apk`.
* **macOS** e **Linux**, com um único comando:

  ```sh
  curl -fsSL https://raw.githubusercontent.com/akkirrai1337/hibiki/main/scripts/install.sh | sh
  ```

  O script escolhe a versão para o seu sistema (macOS Apple Silicon ou Intel, Linux x64), confere com a soma de verificação do lançamento e instala: `hibiki.app` em `/Applications`, ou uma AppImage como `~/.local/bin/hibiki` com uma entrada no menu. No Linux, a AppImage precisa do FUSE 2 (`sudo apt install libfuse2` no Debian/Ubuntu).

  **macOS e Gatekeeper.** O aplicativo não é assinado com um certificado Apple Developer, então uma cópia baixada pelo navegador é bloqueada na primeira abertura. Instalar com o comando acima evita isso. Se você usou o `.dmg`: arraste o aplicativo para Aplicativos e execute uma vez `xattr -cr /Applications/hibiki.app` (ou, no macOS 15, permita em Ajustes do Sistema → Privacidade e Segurança → “Abrir Mesmo Assim”).

As atualizações são oferecidas dentro do aplicativo. No Windows, o novo instalador é executado; no macOS e no Linux, o aplicativo substitui a si mesmo e reinicia (se estiver em uma pasta em que você não pode gravar, ele abre a página do lançamento).

### 🎬 Créditos

- [Anikku](https://github.com/komikku-app/anikku) e [Yuzono anime-extensions](https://github.com/yuzono/anime-extensions): a API de extensões do Aniyomi e o código de compatibilidade, usados sob a licença Apache-2.0.

### 💬 Contato

Para dúvidas, sugestões ou relatos de erros, fale comigo no Discord: `akkirrai`

### 📄 Licença

O hibiki é distribuído sob a [GNU General Public License v3.0](LICENSE).

### ⚖️ Aviso sobre a DMCA

O desenvolvedor deste aplicativo não tem nenhuma afiliação com o conteúdo disponível nele e não armazena nem distribui nenhum conteúdo. Este aplicativo deve ser considerado um navegador web: todo o conteúdo que pode ser encontrado com ele está disponível livremente na internet. Pedidos de remoção com base na DMCA devem ser enviados aos proprietários do site em que o conteúdo está hospedado.
