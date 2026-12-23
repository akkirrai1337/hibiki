package app.hibiki.mpv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlaylistsTest {
    private val base = "https://cdn.test/a/b/720.mp4:hls:manifest.m3u8?token=1"
    private fun rewrite(text: String, maxHeight: Int = 0) = Playlists.rewrite(text, base, maxHeight) { url, kind -> "$kind<$url>" }

    @Test
    fun `segments, keys and maps get addresses of the server`() {
        val out = rewrite("#EXTM3U\r\n#EXT-X-KEY:METHOD=AES-128,URI=\"/key?x=1\",IV=0x1\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:6,\n./seg-1.ts\n#EXTINF:6,\n//other.test/2.ts\n#EXTINF:6,\nhttp://third.test/3.ts\n")
        assertTrue(out.contains("URI=\"SEGMENT<https://cdn.test/key?x=1>\",IV=0x1"))
        assertTrue(out.contains("URI=\"SEGMENT<https://cdn.test/a/b/init.mp4>\""))
        assertTrue(out.contains("\nSEGMENT<https://cdn.test/a/b/seg-1.ts>\n"))
        assertTrue(out.contains("\nSEGMENT<https://other.test/2.ts>\n"))
        assertTrue(out.contains("\nSEGMENT<http://third.test/3.ts>"))
    }

    private val master = """
        #EXTM3U
        #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="hi",NAME="Dub",URI="hi/dub.m3u8"
        #EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="lo",NAME="Dub",URI="lo/dub.m3u8"
        #EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="Subs",URI="subs.m3u8"
        #EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=854x480,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="lo"
        480.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="hi"
        1080.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080,CODECS="hvc1.1.6.L120,mp4a.40.2",AUDIO="hi"
        1080-hevc.m3u8
        #EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2",AUDIO="lo"
        sound.m3u8
    """.trimIndent()

    @Test
    fun `one rendition is left, the best under the limit, with its own sound`() {
        val best = rewrite(master)
        assertTrue(best.contains("PLAYLIST<https://cdn.test/a/b/1080-hevc.m3u8>"))
        assertEquals(1, Regex("#EXT-X-STREAM-INF").findAll(best).count())
        assertTrue(best.contains("hi/dub.m3u8"))
        assertFalse(best.contains("lo/dub.m3u8"))
        assertFalse(best.contains("subs.m3u8"))
        assertTrue(rewrite(master, 720).contains("PLAYLIST<https://cdn.test/a/b/480.m3u8>"))
        // Every one taller: the lowest.
        assertTrue(rewrite(master, 360).contains("PLAYLIST<https://cdn.test/a/b/480.m3u8>"))
    }

    @Test
    fun `renditions that do not say how tall they are go by bitrate`() {
        val text = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=9\nhigh.m3u8\n"
        assertTrue(rewrite(text).contains("high.m3u8"))
        assertTrue(rewrite(text, 480).contains("low.m3u8"))
    }

    @Test
    fun `tells a playlist from an error page`() {
        assertTrue(Playlists.isPlaylist("\uFEFF#EXTM3U\n"))
        assertFalse(Playlists.isPlaylist("<html>"))
    }

    @Test
    fun `a playlist of one file is that file, unless it needs the playlist`() {
        val one = "#EXTM3U\n#EXTINF:1483,\nhttps://localhost/a.ts\n#EXT-X-ENDLIST\n"
        assertEquals("https://localhost/a.ts", Playlists.onlyFile(one))
        assertEquals(null, Playlists.onlyFile(one.replace("#EXTINF", "#EXT-X-MAP:URI=\"i.mp4\"\n#EXTINF")))
        assertEquals(null, Playlists.onlyFile(one.replace("#EXT-X-ENDLIST", "#EXTINF:5,\nhttps://localhost/b.ts")))
    }
}
