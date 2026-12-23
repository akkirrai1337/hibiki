{
  "targets": [{
    "target_name": "hibiki_mpv",
    "sources": ["hibiki_mpv.cc"],
    "include_dirs": ["include"],
    "libraries": ["d3d11.lib", "dxgi.lib", "user32.lib"],
    "msvs_settings": {
      "VCCLCompilerTool": { "ExceptionHandling": 1, "RuntimeLibrary": 0, "AdditionalOptions": ["/std:c++20"] }
    }
  }]
}
