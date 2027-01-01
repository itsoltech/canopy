#include "target.h"

#include <dwmapi.h>
#include <algorithm>

namespace {
struct Control {
  Target target{};
  HANDLE process{};
  DWORD thread{};
  HWINEVENTHOOK destruction{};
  HWND status{};
  HWND stop{};
  HFONT font{};
  bool stopped{};
};

Control control;

bool Named(HANDLE object, const wchar_t* expected) {
  wchar_t name[64]{};
  return object && GetUserObjectInformationW(object, UOI_NAME, name, sizeof(name), nullptr) &&
         _wcsicmp(name, expected) == 0;
}

// A session can contain several window stations and desktops. Never follow a
// desktop switch (including a switch to the secure desktop for a UAC prompt).
bool OnInputDesktop(DWORD thread) {
  HDESK desktop = GetThreadDesktop(GetCurrentThreadId());
  BOOL active = FALSE;
  return Named(GetProcessWindowStation(), L"WinSta0") && Named(desktop, L"Default") &&
         Named(GetThreadDesktop(thread), L"Default") &&
         GetUserObjectInformationW(desktop, UOI_IO, &active, sizeof(active), nullptr) && active;
}

bool Visible(HWND window) {
  DWORD cloaked = 0;
  return window && IsWindowVisible(window) && !IsIconic(window) &&
         SUCCEEDED(DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) &&
         !cloaked;
}

bool Matches(HWND window, DWORD pid, DWORD thread) {
  DWORD owner = 0;
  return Visible(window) && GetAncestor(window, GA_ROOT) == window &&
         GetWindowThreadProcessId(window, &owner) == thread && owner == pid;
}

bool Elevated(HANDLE process) {
  HANDLE token;
  if (!OpenProcessToken(process, TOKEN_QUERY, &token)) return false;
  TOKEN_ELEVATION elevation{};
  DWORD size;
  bool elevated = GetTokenInformation(token, TokenElevation, &elevation, sizeof(elevation), &size) &&
                  elevation.TokenIsElevated;
  CloseHandle(token);
  return elevated;
}

bool ReadIdentity(HANDLE process, HWND window, DWORD pid, Target& result) {
  FILETIME created, exited, kernel, user;
  std::wstring path(32768, L'\0');
  DWORD length = static_cast<DWORD>(path.size());
  if (!Elevated(process) || !GetProcessTimes(process, &created, &exited, &kernel, &user) ||
      !QueryFullProcessImageNameW(process, 0, path.data(), &length)) return false;

  path.resize(length);
  auto separator = path.find_last_of(L"\\/");
  if (separator == path.npos || separator + 1 == path.size()) return false;
  auto app = path.substr(separator + 1);
  // Keep the executable name literal in the approval and status windows.
  for (auto c : app) {
    if (c < 32 || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) return false;
  }
  auto time = (static_cast<unsigned long long>(created.dwHighDateTime) << 32) | created.dwLowDateTime;
  result = {window, pid, time, app};
  return true;
}

void CALLBACK OnDestroy(HWINEVENTHOOK hook, DWORD, HWND window, LONG object, LONG child, DWORD, DWORD) {
  if (control.destruction == hook && window == control.target.window &&
      object == OBJID_WINDOW && child == CHILDID_SELF) control.stopped = true;
}

constexpr int stopId = 1;

LRESULT CALLBACK StatusProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
  if (message == WM_MOUSEACTIVATE) return MA_NOACTIVATE;
  if (message == WM_CLOSE || message == WM_DESTROY ||
      (message == WM_COMMAND && LOWORD(wParam) == stopId && HIWORD(wParam) == BN_CLICKED)) {
    control.stopped = true;
    return 0;
  }
  return DefWindowProcW(window, message, wParam, lParam);
}

bool ShowStatus() {
  WNDCLASSW cls{};
  cls.hInstance = GetModuleHandleW(nullptr);
  cls.lpfnWndProc = StatusProc;
  cls.hCursor = LoadCursorW(nullptr, IDC_ARROW);
  cls.hbrBackground = GetSysColorBrush(COLOR_BTNFACE);
  cls.lpszClassName = L"CanopyInputStatus";
  if (!RegisterClassW(&cls) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return false;

  MONITORINFO monitor{};
  monitor.cbSize = sizeof(monitor);
  if (!GetMonitorInfoW(MonitorFromWindow(control.target.window, MONITOR_DEFAULTTONULL), &monitor))
    return false;
  auto work = monitor.rcWork;
  auto window = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE,
      cls.lpszClassName, L"Canopy", WS_POPUP | WS_BORDER, work.left, work.top, 1, 1,
      nullptr, nullptr, cls.hInstance, nullptr);
  if (!window) return false;
  control.status = window;

  UINT dpi = GetDpiForWindow(window);
  auto px = [dpi](int value) { return MulDiv(value, dpi, 96); };
  int width = std::min<int>(work.right - work.left - px(16), px(380));
  int height = px(58);
  if (!dpi || width < px(260) || work.bottom - work.top < height + px(16)) return false;
  NONCLIENTMETRICSW metrics{};
  metrics.cbSize = sizeof(metrics);
  if (!SystemParametersInfoForDpi(SPI_GETNONCLIENTMETRICS, sizeof(metrics), &metrics, 0, dpi))
    return false;
  control.font = CreateFontIndirectW(&metrics.lfMessageFont);
  if (!control.font) return false;
  auto label = [&](const wchar_t* text, int y) {
    return CreateWindowExW(0, L"STATIC", text, WS_CHILD | WS_VISIBLE | SS_NOPREFIX | SS_ENDELLIPSIS,
        px(12), px(y), width - px(116), px(21), window, nullptr, cls.hInstance, nullptr);
  };
  auto status = label(L"Canopy controls this app", 7);
  auto name = label(control.target.app.c_str(), 28);
  control.stop = CreateWindowExW(0, L"BUTTON", L"Stop", WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
      width - px(92), px(11), px(80), px(34), window, reinterpret_cast<HMENU>(stopId),
      cls.hInstance, nullptr);
  if (!status || !name || !control.stop) return false;
  for (HWND child : {status, name, control.stop})
    SendMessageW(child, WM_SETFONT, reinterpret_cast<WPARAM>(control.font), FALSE);
  // Avoid covering the bottom row of actions in a dialog. SetWindowPos
  // honors NOACTIVATE even if the launcher supplied a startup show state.
  RECT target;
  if (!GetWindowRect(control.target.window, &target)) return false;
  int x = work.right - width - px(8);
  int y = work.bottom - height - px(8);
  if (target.bottom > y && target.right > x) {
    y = work.top + px(8);
    x = target.left > work.left + width + px(8) ? work.left + px(8)
                                                 : work.left + (work.right - work.left - width) / 2;
  }
  if (!SetWindowPos(window, HWND_TOPMOST, x, y, width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW))
    return false;
  UpdateWindow(window);
  return true;
}

bool StopAvailable() {
  RECT rect;
  if (!Visible(control.status) || !IsWindowVisible(control.stop) || !IsWindowEnabled(control.stop) ||
      !GetWindowRect(control.stop, &rect)) return false;
  POINT center{rect.left + (rect.right - rect.left) / 2, rect.top + (rect.bottom - rect.top) / 2};
  return WindowFromPhysicalPoint(center) == control.stop;
}
}  // namespace

bool IdentifyTarget(HWND window, Target& result) {
  DWORD pid = 0, ownSession, session;
  DWORD thread = GetWindowThreadProcessId(window, &pid);
  if (!thread || pid == GetCurrentProcessId() || !OnInputDesktop(thread) ||
      !ProcessIdToSessionId(GetCurrentProcessId(), &ownSession) || !ownSession ||
      !ProcessIdToSessionId(pid, &session) || session != ownSession ||
      !Matches(window, pid, thread)) return false;
  HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!process) return false;
  bool identified = ReadIdentity(process, window, pid, result) && Matches(window, pid, thread);
  CloseHandle(process);
  return identified;
}

bool BeginControl(const Target& target) {
  EndControl();
  control.thread = GetWindowThreadProcessId(target.window, nullptr);
  if (!control.thread || !target.pid) return false;
  control.process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, target.pid);
  if (!control.process) return false;
  // End the session on destruction even if the same thread reuses the HWND.
  control.destruction = SetWinEventHook(EVENT_OBJECT_DESTROY, EVENT_OBJECT_DESTROY, nullptr,
      OnDestroy, target.pid, control.thread, WINEVENT_OUTOFCONTEXT);
  if (!control.destruction || !IdentifyTarget(target.window, control.target) ||
      control.target.pid != target.pid || control.target.created != target.created ||
      (!target.app.empty() && target.app != control.target.app) || !ShowStatus() ||
      !StillControlling()) {
    EndControl();
    return false;
  }
  return true;
}

bool StillControlling() {
  return control.process && !control.stopped &&
         WaitForSingleObject(control.process, 0) == WAIT_TIMEOUT &&
         OnInputDesktop(control.thread) && StopAvailable() &&
         Matches(control.target.window, control.target.pid, control.thread);
}

const Target* input::ActiveTarget() {
  return StillControlling() ? &control.target : nullptr;
}

void EndControl() {
  if (control.destruction) UnhookWinEvent(control.destruction);
  if (control.status) DestroyWindow(control.status);
  if (control.font) DeleteObject(control.font);
  if (control.process) CloseHandle(control.process);
  control = {};
}
