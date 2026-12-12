#include "target.h"
#include "trust.h"

#include <shellapi.h>
#include <objbase.h>
#include <limits>
#include <string_view>

namespace {
constexpr ULONGLONG lifetime = 300000;
constexpr DWORD maxCommand = 64;
const std::wstring prefix = L"\\\\.\\pipe\\CanopyDesktopInput-";

template<class T>
bool Number(std::wstring_view value, T& result) {
  result = 0;
  if (value.empty() || value.size() > 20) return false;
  for (auto c : value) {
    if (c < L'0' || c > L'9') return false;
    auto digit = static_cast<T>(c - L'0');
    if (result > ((std::numeric_limits<T>::max)() - digit) / 10) return false;
    result = result * 10 + digit;
  }
  return result > 0;
}

bool Write(HANDLE pipe, const std::string& line) {
  DWORD sent = 0;
  return WriteFile(pipe, line.data(), static_cast<DWORD>(line.size()), &sent, nullptr) &&
         sent == line.size();
}

bool Report(const Target& target) {
  char name[1024]{};
  if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, target.app.c_str(), -1,
                            name, sizeof(name), nullptr, nullptr)) return false;
  return Write(GetStdHandle(STD_OUTPUT_HANDLE),
               std::to_string(target.pid) + "\t" + std::to_string(target.created) + "\t" + name + "\n");
}

bool ReadLine(std::string& line) {
  line.clear();
  char c;
  DWORD read;
  while (line.size() <= maxCommand && ReadFile(GetStdHandle(STD_INPUT_HANDLE), &c, 1, &read, nullptr) && read == 1) {
    if (c == '\n') return !line.empty();
    if (c < ' ' || c > '~') return false;
    line += c;
  }
  return false;
}

bool Answer(HANDLE pipe) {
  char data[512];
  DWORD size;
  return ReadFile(pipe, data, sizeof(data), &size, nullptr) && size &&
         Write(GetStdHandle(STD_OUTPUT_HANDLE), std::string(data, size) + "\n");
}

// Only the unprivileged launcher sees stdio. A local Stop must end it even while stdin is idle.
void CALLBACK PeerExited(void*, BOOLEAN) {
  ExitProcess(0);
}

int Launch(const std::wstring& image, const Target& target) {
  GUID nonce{};
  wchar_t id[40]{};
  if (FAILED(CoCreateGuid(&nonce)) || !StringFromGUID2(nonce, id, 40)) return 1;
  auto name = prefix + id;
  HANDLE pipe = CreateNamedPipeW(name.c_str(), PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
      PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
      1, 1024, 1024, 0, nullptr);
  if (pipe == INVALID_HANDLE_VALUE) return 1;
  auto args = L"control " + std::wstring(id) + L" " + std::to_wstring(GetCurrentProcessId()) +
      L" " + std::to_wstring(reinterpret_cast<UINT_PTR>(target.window)) +
      L" " + std::to_wstring(target.pid) + L" " + std::to_wstring(target.created) +
      L" " + std::to_wstring(GetTickCount64() + lifetime);
  SHELLEXECUTEINFOW launch{};
  launch.cbSize = sizeof(launch);
  launch.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI;
  launch.lpVerb = L"runas";
  launch.lpFile = image.c_str();
  launch.lpParameters = args.c_str();
  launch.nShow = SW_SHOWNORMAL;
  if (!ShellExecuteExW(&launch) || !launch.hProcess) return 1;
  HANDLE watch;
  if (!RegisterWaitForSingleObject(&watch, launch.hProcess, PeerExited, nullptr, INFINITE, WT_EXECUTEONLYONCE))
    return 1;
  ULONG client;
  if ((!ConnectNamedPipe(pipe, nullptr) && GetLastError() != ERROR_PIPE_CONNECTED) ||
      !GetNamedPipeClientProcessId(pipe, &client) || client != GetProcessId(launch.hProcess) ||
      !Write(pipe, "begin") || !Answer(pipe)) return 1;
  std::string command;
  while (ReadLine(command) && Write(pipe, command) && Answer(pipe)) {}
  return 0;
}

bool Pump() {
  MSG msg;
  while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
    if (msg.message == WM_QUIT) return false;
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  return true;
}

bool Active(ULONGLONG deadline) {
  auto now = GetTickCount64();
  return deadline > now && deadline - now <= lifetime;
}

void Serve(HANDLE pipe, HANDLE launcher, const Target& target, ULONGLONG deadline) {
  bool started = false;
  auto startup = GetTickCount64() + 10000;
  while (Pump() && Active(deadline) && (started ? StillControlling() : GetTickCount64() < startup)) {
    DWORD available;
    if (!PeekNamedPipe(pipe, nullptr, 0, nullptr, &available, nullptr)) break;
    if (!available) {
      if (MsgWaitForMultipleObjects(1, &launcher, FALSE, 40, QS_ALLINPUT) == WAIT_OBJECT_0) break;
      continue;
    }
    char data[maxCommand];
    DWORD read;
    if (!ReadFile(pipe, data, sizeof(data), &read, nullptr) || !read || !Active(deadline)) break;
    // A disconnected pipe may still contain the last command queued before cancellation.
    if (WaitForSingleObject(launcher, 0) != WAIT_TIMEOUT) break;
    std::string command(data, read);
    if (!started) {
      if (command != "begin" || !BeginControl(target) || !Write(pipe, "ok")) break;
      started = true;
    } else if (!Write(pipe, PerformInput(command))) break;
  }
  EndControl();
}

// Strict arguments; the only resource opened on behalf of the launcher is a local, fixed-prefix pipe.
int Control(const std::wstring& image, wchar_t** args) {
  DWORD parent;
  UINT_PTR hwnd;
  ULONGLONG deadline;
  GUID nonce{};
  Target target{};
  if (!IsAdministrator() || wcslen(args[2]) != 38 || FAILED(CLSIDFromString(args[2], &nonce)) ||
      !Number(args[3], parent) || !Number(args[4], hwnd) || !Number(args[5], target.pid) ||
      !Number(args[6], target.created) || !Number(args[7], deadline) || !Active(deadline)) return 1;
  target.window = reinterpret_cast<HWND>(hwnd);
  HANDLE pipe = CreateFileW((prefix + args[2]).c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr,
                            OPEN_EXISTING, SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr);
  ULONG server;
  // Never block the thread that owns Stop waiting for the launcher to read its reply.
  DWORD mode = PIPE_READMODE_MESSAGE | PIPE_NOWAIT;
  if (pipe == INVALID_HANDLE_VALUE || !GetNamedPipeServerProcessId(pipe, &server) ||
      server != parent || !SetNamedPipeHandleState(pipe, &mode, nullptr, nullptr))
    return 1;
  HANDLE launcher = OpenLauncher(server, image);
  if (!launcher) return 1;
  Serve(pipe, launcher, target, deadline);
  CloseHandle(launcher);
  CloseHandle(pipe);
  return 0;
}
}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
  if (!SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32) ||
      !SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) ||
      FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE))) return 1;
  int argc = 0;
  auto args = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (!args || argc < 2) return 1;
  auto image = TrustedImage();
  if (image.empty()) return 3;
  std::wstring_view role(args[1]);
  if (argc == 2 && role == L"verify") return 0;
  if (argc == 8 && role == L"control") return Control(image, args);
  Target target{};
  UINT_PTR hwnd;
  std::string command;
  if (argc != 3 || role != L"inspect" || IsAdministrator() || !Number(args[2], hwnd) ||
      !IdentifyTarget(reinterpret_cast<HWND>(hwnd), target) || !Report(target) ||
      !ReadLine(command) || command != "start") return 1;
  return Launch(image, target);
}
