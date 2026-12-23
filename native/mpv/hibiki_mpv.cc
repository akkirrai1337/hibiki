// mpv for the Windows app: libmpv draws into Direct3D textures that Electron shows on the page
// (sharedTexture). One player per process, and that process is a utility one: the page gets the textures
// from it directly, so neither a busy main process nor a crash of mpv's touches the other. A thread of its
// own reads mpv's events and another draws.
//
// Node-API only, so one build works with every Electron. libmpv is loaded at run time, by create().
#define NAPI_VERSION 8
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <d3d11_4.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include <node_api.h>

#include <atomic>
#include <cmath>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include <mpv/client.h>
#include <mpv/render.h>
#include <mpv/render_d3d11.h>

using Microsoft::WRL::ComPtr;

namespace {

#define MPV_FUNCTIONS(X) \
  X(mpv_create) X(mpv_initialize) X(mpv_terminate_destroy) X(mpv_set_option_string) \
  X(mpv_command_async) X(mpv_set_property_async) X(mpv_get_property) X(mpv_observe_property) \
  X(mpv_wait_event) X(mpv_wakeup) X(mpv_error_string) X(mpv_request_log_messages) X(mpv_free) \
  X(mpv_render_context_create) X(mpv_render_context_set_update_callback) X(mpv_render_context_update) \
  X(mpv_render_context_render) X(mpv_render_context_free)

struct Mpv {
#define X(name) decltype(&::name) name = nullptr;
  MPV_FUNCTIONS(X)
#undef X
} api;
HMODULE library = nullptr;

/** Frames on their way: one being drawn, one or two crossing to the page, one on screen, one held back. */
constexpr int kTextures = 6;

struct Texture {
  ComPtr<ID3D11Texture2D> texture;
  HANDLE handle = nullptr;
  /** The same handle as the page's process knows it. */
  HANDLE remote = nullptr;
  int width = 0, height = 0;
  std::atomic<bool> busy{false};
};

struct Message {
  std::string type, name, text;
  double number = 0;
  bool hasNumber = false;
  int slot = -1, width = 0, height = 0;
  HANDLE handle = nullptr;
};

struct Player {
  mpv_handle* mpv = nullptr;
  mpv_render_context* render = nullptr;
  ComPtr<ID3D11Device> device;
  ComPtr<ID3D11DeviceContext> context;
  ComPtr<ID3D11Query> finished;
  Texture textures[kTextures];
  HANDLE wake = nullptr;
  HANDLE page = nullptr;
  std::atomic<bool> quit{false};
  std::atomic<int> width{0}, height{0};
  /** The picture has to be drawn once more: its size became known, or there was no texture for it. */
  std::atomic<bool> again{false}, missed{false};
  std::atomic<int64_t> shown{0}, skipped{0};
  std::thread events, drawing;
  napi_threadsafe_function send = nullptr;
};
Player* player = nullptr;

void post(Player* p, Message* message) {
  if (napi_call_threadsafe_function(p->send, message, napi_tsfn_nonblocking) != napi_ok) delete message;
}

void set(napi_env env, napi_value object, const char* key, double value) {
  napi_value v; napi_create_double(env, value, &v); napi_set_named_property(env, object, key, v);
}
void set(napi_env env, napi_value object, const char* key, const std::string& value) {
  napi_value v; napi_create_string_utf8(env, value.data(), value.size(), &v); napi_set_named_property(env, object, key, v);
}

void deliver(napi_env env, napi_value callback, void*, void* data) {
  Message* m = static_cast<Message*>(data);
  if (env) {
    napi_handle_scope scope; napi_open_handle_scope(env, &scope);
    napi_value object, undefined;
    napi_create_object(env, &object);
    napi_get_undefined(env, &undefined);
    set(env, object, "type", m->type);
    if (!m->name.empty()) set(env, object, "name", m->name);
    if (m->hasNumber) set(env, object, "value", m->number);
    else if (!m->text.empty()) set(env, object, "value", m->text);
    if (m->slot >= 0) {
      set(env, object, "slot", m->slot);
      set(env, object, "width", m->width);
      set(env, object, "height", m->height);
      napi_value buffer;
      napi_create_buffer_copy(env, sizeof(HANDLE), &m->handle, nullptr, &buffer);
      napi_set_named_property(env, object, "handle", buffer);
    }
    napi_call_function(env, undefined, callback, 1, &object, nullptr);
    napi_close_handle_scope(env, scope);
  }
  delete m;
}

void drop(Player* p, Texture& t) {
  if (t.remote) DuplicateHandle(p->page, t.remote, nullptr, nullptr, 0, FALSE, DUPLICATE_CLOSE_SOURCE);
  t.remote = nullptr;
  if (t.handle) CloseHandle(t.handle);
  t.handle = nullptr;
  t.texture.Reset();
  t.width = t.height = 0;
}

bool fit(Player* p, Texture& t, int width, int height) {
  if (t.texture && t.width == width && t.height == height) return true;
  drop(p, t);
  D3D11_TEXTURE2D_DESC desc = {};
  desc.Width = width;
  desc.Height = height;
  desc.MipLevels = desc.ArraySize = desc.SampleDesc.Count = 1;
  desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
  desc.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE;
  desc.MiscFlags = D3D11_RESOURCE_MISC_SHARED | D3D11_RESOURCE_MISC_SHARED_NTHANDLE;
  if (FAILED(p->device->CreateTexture2D(&desc, nullptr, &t.texture))) return false;
  ComPtr<IDXGIResource1> resource;
  if (FAILED(t.texture.As(&resource)) ||
      FAILED(resource->CreateSharedHandle(nullptr, DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE, nullptr, &t.handle)) ||
      !DuplicateHandle(GetCurrentProcess(), t.handle, p->page, &t.remote, 0, FALSE, DUPLICATE_SAME_ACCESS)) {
    drop(p, t);
    return false;
  }
  t.width = width;
  t.height = height;
  return true;
}

void draw(Player* p) {
  while (!p->quit) {
    WaitForSingleObject(p->wake, INFINITE);
    if (p->quit) break;
    const bool fresh = api.mpv_render_context_update(p->render) & MPV_RENDER_UPDATE_FRAME;
    if (!p->again.exchange(false) && !fresh) continue;
    const int width = p->width, height = p->height;
    Texture* free = nullptr;
    int slot = 0;
    for (int i = 0; i < kTextures && width > 0 && height > 0; i++) {
      if (!p->textures[i].busy) { free = &p->textures[i]; slot = i; break; }
    }
    if (free && !fit(p, *free, width, height)) free = nullptr;
    // Without a texture to draw on the frame is still taken, or mpv waits for it.
    int skip = free ? 0 : 1;
    mpv_d3d11_fbo target = {free ? free->texture.Get() : nullptr};
    mpv_render_param params[] = {
      {MPV_RENDER_PARAM_D3D11_FBO, &target}, {MPV_RENDER_PARAM_SKIP_RENDERING, &skip}, {MPV_RENDER_PARAM_INVALID, nullptr}};
    const int result = api.mpv_render_context_render(p->render, params);
    if (!free || result < 0) {
      p->skipped++;
      p->missed = true;
      continue;
    }
    p->missed = false;
    // The page reads the texture on another device: it is handed over only once it is really drawn.
    p->context->End(p->finished.Get());
    p->context->Flush();
    for (int spins = 0; p->context->GetData(p->finished.Get(), nullptr, 0, 0) == S_FALSE && !p->quit; spins++) {
      if (spins < 50) SwitchToThread(); else Sleep(1);
    }
    free->busy = true;
    p->shown++;
    auto* m = new Message;
    m->type = "frame";
    m->slot = slot;
    m->width = width;
    m->height = height;
    m->handle = free->remote;
    post(p, m);
  }
}

void listen(Player* p) {
  while (!p->quit) {
    mpv_event* event = api.mpv_wait_event(p->mpv, -1);
    if (event->event_id == MPV_EVENT_SHUTDOWN) break;
    if (event->event_id == MPV_EVENT_NONE) continue;
    auto* m = new Message;
    switch (event->event_id) {
      case MPV_EVENT_PROPERTY_CHANGE: {
        auto* property = static_cast<mpv_event_property*>(event->data);
        m->type = "property";
        m->name = property->name;
        if (property->format == MPV_FORMAT_DOUBLE) {
          m->number = *static_cast<double*>(property->data);
          m->hasNumber = true;
          if (m->name == "dwidth" || m->name == "dheight") {
            // The first picture may have been drawn already, and paused there is no second.
            if ((m->name == "dwidth" ? p->width : p->height).exchange(static_cast<int>(m->number)) != static_cast<int>(m->number)) {
              p->again = true;
              SetEvent(p->wake);
            }
          }
        } else if (property->format == MPV_FORMAT_STRING) {
          m->text = *static_cast<char**>(property->data);
        }
        break;
      }
      case MPV_EVENT_LOG_MESSAGE: {
        auto* line = static_cast<mpv_event_log_message*>(event->data);
        m->type = "log";
        m->name = line->prefix;
        m->text = line->text;
        break;
      }
      case MPV_EVENT_END_FILE: {
        auto* end = static_cast<mpv_event_end_file*>(event->data);
        m->type = "end";
        m->name = end->reason == MPV_END_FILE_REASON_EOF ? "eof" : end->reason == MPV_END_FILE_REASON_ERROR ? "error" : "stop";
        if (end->reason == MPV_END_FILE_REASON_ERROR) m->text = api.mpv_error_string(end->error);
        break;
      }
      case MPV_EVENT_COMMAND_REPLY:
      case MPV_EVENT_SET_PROPERTY_REPLY:
        if (event->error >= 0) { delete m; continue; }
        m->type = "refused";
        m->text = api.mpv_error_string(event->error);
        break;
      case MPV_EVENT_START_FILE: m->type = "start"; break;
      case MPV_EVENT_FILE_LOADED: m->type = "loaded"; break;
      case MPV_EVENT_PLAYBACK_RESTART: m->type = "restart"; break;
      case MPV_EVENT_SEEK: m->type = "seek"; break;
      default: delete m; continue;
    }
    post(p, m);
  }
}

void destroy(Player* p) {
  p->quit = true;
  if (p->wake) SetEvent(p->wake);
  if (p->drawing.joinable()) p->drawing.join();
  // Before the handle, as render.h asks.
  if (p->render) api.mpv_render_context_free(p->render);
  if (p->mpv) api.mpv_wakeup(p->mpv);
  if (p->events.joinable()) p->events.join();
  if (p->mpv) api.mpv_terminate_destroy(p->mpv);
  for (auto& t : p->textures) drop(p, t);
  if (p->wake) CloseHandle(p->wake);
  if (p->page) CloseHandle(p->page);
  if (p->send) napi_release_threadsafe_function(p->send, napi_tsfn_abort);
  delete p;
}

std::string text(napi_env env, napi_value value) {
  size_t length = 0;
  napi_value string;
  if (napi_coerce_to_string(env, value, &string) != napi_ok) return "";
  napi_get_value_string_utf8(env, string, nullptr, 0, &length);
  std::string result(length, '\0');
  napi_get_value_string_utf8(env, string, result.data(), length + 1, &length);
  return result;
}

napi_value fail(napi_env env, const std::string& reason) {
  napi_throw_error(env, nullptr, reason.c_str());
  return nullptr;
}

std::vector<napi_value> arguments(napi_env env, napi_callback_info info) {
  size_t count = 8;
  napi_value values[8];
  napi_get_cb_info(env, info, &count, values, nullptr, nullptr);
  return {values, values + std::min<size_t>(count, 8)};
}

/** The graphics card the page is drawn on, where there are several: another's textures it can't open. */
ComPtr<IDXGIAdapter> card(uint32_t vendor, uint32_t device) {
  ComPtr<IDXGIFactory1> factory;
  ComPtr<IDXGIAdapter> adapter;
  if (!vendor || FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))) return nullptr;
  for (UINT i = 0; SUCCEEDED(factory->EnumAdapters(i, adapter.ReleaseAndGetAddressOf())); i++) {
    DXGI_ADAPTER_DESC desc;
    if (SUCCEEDED(adapter->GetDesc(&desc)) && desc.VendorId == vendor && desc.DeviceId == device) return adapter;
  }
  return nullptr;
}

/** create(libraryPath, processOfThePage, {option: value}, callback, vendorOfTheCard, idOfTheCard) */
napi_value Create(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info);
  if (args.size() < 4) return fail(env, "create(path, pid, options, callback)");
  if (player) return fail(env, "there is a player already");
  if (!library) {
    const std::string path = text(env, args[0]);
    std::wstring wide(MultiByteToWideChar(CP_UTF8, 0, path.c_str(), -1, nullptr, 0), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, path.c_str(), -1, wide.data(), static_cast<int>(wide.size()));
    HMODULE loaded = LoadLibraryExW(wide.c_str(), nullptr, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!loaded) return fail(env, "libmpv did not load: error " + std::to_string(GetLastError()));
#define X(name) \
    api.name = reinterpret_cast<decltype(api.name)>(GetProcAddress(loaded, #name)); \
    if (!api.name) return fail(env, "libmpv has no " #name);
    MPV_FUNCTIONS(X)
#undef X
    library = loaded;
  }

  auto* p = new Player;
  napi_value name;
  napi_create_string_utf8(env, "hibiki-mpv", NAPI_AUTO_LENGTH, &name);
  napi_create_threadsafe_function(env, args[3], nullptr, name, 0, 1, nullptr, nullptr, nullptr, deliver, &p->send);
  auto give_up = [&](const std::string& reason) { destroy(p); return fail(env, reason); };

  p->wake = CreateEventW(nullptr, FALSE, FALSE, nullptr);
  uint32_t pid = 0;
  napi_get_value_uint32(env, args[1], &pid);
  p->page = OpenProcess(PROCESS_DUP_HANDLE, FALSE, pid);
  if (!p->page) return give_up("no access to the page's process: error " + std::to_string(GetLastError()));
  uint32_t vendor = 0, device = 0;
  if (args.size() >= 6) {
    napi_get_value_uint32(env, args[4], &vendor);
    napi_get_value_uint32(env, args[5], &device);
  }
  ComPtr<IDXGIAdapter> adapter = card(vendor, device);
  HRESULT made = D3D11CreateDevice(adapter.Get(), adapter ? D3D_DRIVER_TYPE_UNKNOWN : D3D_DRIVER_TYPE_HARDWARE, nullptr,
    D3D11_CREATE_DEVICE_VIDEO_SUPPORT | D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0, D3D11_SDK_VERSION, &p->device, nullptr, &p->context);
  if (FAILED(made)) return give_up("no Direct3D 11 device");
  D3D11_QUERY_DESC query = {D3D11_QUERY_EVENT, 0};
  if (FAILED(p->device->CreateQuery(&query, &p->finished))) return give_up("no Direct3D 11 query");

  p->mpv = api.mpv_create();
  if (!p->mpv) return give_up("mpv did not start");
  api.mpv_set_option_string(p->mpv, "vo", "libmpv");
  napi_value keys;
  uint32_t count = 0;
  napi_get_property_names(env, args[2], &keys);
  napi_get_array_length(env, keys, &count);
  for (uint32_t i = 0; i < count; i++) {
    napi_value key, value;
    napi_get_element(env, keys, i, &key);
    napi_get_property(env, args[2], key, &value);
    const int result = api.mpv_set_option_string(p->mpv, text(env, key).c_str(), text(env, value).c_str());
    if (result < 0) return give_up("option " + text(env, key) + ": " + api.mpv_error_string(result));
  }
  api.mpv_request_log_messages(p->mpv, "warn");
  int result = api.mpv_initialize(p->mpv);
  if (result < 0) return give_up(std::string("mpv did not start: ") + api.mpv_error_string(result));

  mpv_d3d11_init_params init = {p->device.Get()};
  mpv_render_param params[] = {
    {MPV_RENDER_PARAM_API_TYPE, const_cast<char*>(MPV_RENDER_API_TYPE_D3D11)},
    {MPV_RENDER_PARAM_D3D11_INIT_PARAMS, &init}, {MPV_RENDER_PARAM_INVALID, nullptr}};
  result = api.mpv_render_context_create(&p->render, p->mpv, params);
  if (result < 0) return give_up(std::string("mpv can't draw: ") + api.mpv_error_string(result));
  api.mpv_render_context_set_update_callback(p->render, [](void* wake) { SetEvent(static_cast<HANDLE>(wake)); }, p->wake);
  api.mpv_observe_property(p->mpv, 0, "dwidth", MPV_FORMAT_DOUBLE);
  api.mpv_observe_property(p->mpv, 0, "dheight", MPV_FORMAT_DOUBLE);
  p->events = std::thread(listen, p);
  p->drawing = std::thread(draw, p);
  player = p;
  return nullptr;
}

/** command(name, ...args) */
napi_value Command(napi_env env, napi_callback_info info) {
  if (!player) return fail(env, "no player");
  std::vector<std::string> words;
  for (napi_value value : arguments(env, info)) words.push_back(text(env, value));
  std::vector<const char*> list;
  for (const auto& word : words) list.push_back(word.c_str());
  list.push_back(nullptr);
  api.mpv_command_async(player->mpv, 1, list.data());
  return nullptr;
}

/** set(property, value) */
napi_value Set(napi_env env, napi_callback_info info) {
  if (!player) return fail(env, "no player");
  auto args = arguments(env, info);
  if (args.size() < 2) return fail(env, "set(property, value)");
  const std::string value = text(env, args[1]);
  const char* data = value.c_str();
  api.mpv_set_property_async(player->mpv, 1, text(env, args[0]).c_str(), MPV_FORMAT_STRING, &data);
  return nullptr;
}

/** observe(property, isNumber) */
napi_value Observe(napi_env env, napi_callback_info info) {
  if (!player) return fail(env, "no player");
  auto args = arguments(env, info);
  if (args.size() < 2) return fail(env, "observe(property, isNumber)");
  bool number = false;
  napi_get_value_bool(env, args[1], &number);
  api.mpv_observe_property(player->mpv, 0, text(env, args[0]).c_str(), number ? MPV_FORMAT_DOUBLE : MPV_FORMAT_STRING);
  return nullptr;
}

/** get(property): the property as text, or undefined. Waits for mpv's core, so not for hot paths. */
napi_value Get(napi_env env, napi_callback_info info) {
  if (!player) return fail(env, "no player");
  auto args = arguments(env, info);
  if (args.empty()) return fail(env, "get(property)");
  char* value = nullptr;
  if (api.mpv_get_property(player->mpv, text(env, args[0]).c_str(), MPV_FORMAT_STRING, &value) < 0) return nullptr;
  napi_value result;
  napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, &result);
  api.mpv_free(value);
  return result;
}

/** release(slot): the page is done with the frame. */
napi_value Release(napi_env env, napi_callback_info info) {
  auto args = arguments(env, info);
  int32_t slot = -1;
  if (!args.empty()) napi_get_value_int32(env, args[0], &slot);
  if (player && slot >= 0 && slot < kTextures) {
    player->textures[slot].busy = false;
    if (player->missed.exchange(false)) {
      player->again = true;
      SetEvent(player->wake);
    }
  }
  return nullptr;
}

napi_value Statistics(napi_env env, napi_callback_info) {
  napi_value object;
  napi_create_object(env, &object);
  set(env, object, "shown", player ? static_cast<double>(player->shown) : 0);
  set(env, object, "skipped", player ? static_cast<double>(player->skipped) : 0);
  return object;
}

napi_value Destroy(napi_env, napi_callback_info) {
  if (player) {
    Player* p = player;
    player = nullptr;
    destroy(p);
  }
  return nullptr;
}

napi_value Init(napi_env env, napi_value exports) {
  const napi_property_descriptor properties[] = {
#define F(name, function) {name, nullptr, function, nullptr, nullptr, nullptr, napi_default, nullptr}
    F("create", Create), F("command", Command), F("set", Set), F("observe", Observe), F("get", Get),
    F("release", Release), F("statistics", Statistics), F("destroy", Destroy),
#undef F
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  napi_add_env_cleanup_hook(env, [](void*) { Destroy(nullptr, nullptr); }, nullptr);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
