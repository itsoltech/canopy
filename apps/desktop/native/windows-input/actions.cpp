#include "target.h"

#include <charconv>
#include <string_view>

namespace {
using std::string_view;

constexpr auto invalid = "Unsupported input. Choose a click or an allowed key.";
constexpr auto inactive = "Input paused. Focus the approved window and release any keys or buttons.";
constexpr auto obscured = "Click blocked. Choose a visible point in the approved window.";

bool BelongsTo(const Target& target, HWND window) {
  DWORD pid = 0;
  return window && GetWindowThreadProcessId(window, &pid) && pid == target.pid &&
         GetAncestor(window, GA_ROOT) == target.window;
}

bool Held(int key) {
  return (GetAsyncKeyState(key) & 0x8000) != 0;
}

enum class Action { Click, Key, MenuKey };

bool AttachedMenu(const Target& target, const GUITHREADINFO& info) {
  // A context menu can have the same owner. Only the focused menu bar
  // attached to the approved HWND (including its open submenus) qualifies.
  if (!(info.flags & GUI_INMENUMODE) || info.hwndMenuOwner != target.window) return false;
  MENUBARINFO bar{};
  bar.cbSize = sizeof(bar);
  if (!GetMenuBarInfo(target.window, OBJID_MENU, 0, &bar) || !bar.fBarFocused ||
      !bar.hMenu || bar.hMenu != GetMenu(target.window)) return false;
  if (bar.hwndMenu) {
    DWORD pid = 0;
    DWORD thread = GetWindowThreadProcessId(bar.hwndMenu, &pid);
    if (!thread || pid != target.pid || thread != GetWindowThreadProcessId(target.window, nullptr))
      return false;
  }
  return !info.hwndFocus || BelongsTo(target, info.hwndFocus);
}

// SendInput uses the system input stream. Never activate a window to make
// the check pass, or send while a capture or system menu can redirect input.
bool Ready(const Target& target, Action action) {
  if (!StillControlling() || !IsWindowEnabled(target.window)) return false;
  GUITHREADINFO info{};
  info.cbSize = sizeof(info);
  if (!GetGUIThreadInfo(0, &info) || info.hwndActive != target.window || info.hwndCapture ||
      info.hwndMoveSize || (info.flags & (GUI_INMOVESIZE | GUI_SYSTEMMENUMODE)))
    return false;
  if (info.hwndMenuOwner || (info.flags & (GUI_INMENUMODE | GUI_POPUPMENUMODE))) {
    if (action != Action::MenuKey || !AttachedMenu(target, info)) return false;
  } else if (action != Action::Click && !BelongsTo(target, info.hwndFocus)) return false;
  for (int key : {VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN, VK_LBUTTON, VK_RBUTTON,
                  VK_MBUTTON, VK_XBUTTON1, VK_XBUTTON2}) {
    if (Held(key)) return false;
  }
  return GetForegroundWindow() == target.window;
}

bool Send(INPUT* batch, UINT count) {
  if (SendInput(count, batch, sizeof(INPUT)) == count) return true;
  // A partial sequence must never be replayed.
  EndControl();
  return false;
}

constexpr auto failed = "Windows interrupted input. Check the app before continuing.";

WORD KeyCode(string_view name) {
  if (name.size() == 1) {
    char c = name.front();
    if (c >= 'a' && c <= 'z') return static_cast<WORD>('A' + c - 'a');
    if (c >= '0' && c <= '9') return static_cast<WORD>(c);
  }
  static constexpr struct {
    string_view name;
    WORD code;
  } keys[] = {
    {"f1", VK_F1}, {"f2", VK_F2}, {"f3", VK_F3}, {"f4", VK_F4},
    {"f5", VK_F5}, {"f6", VK_F6}, {"f7", VK_F7}, {"f8", VK_F8},
    {"f9", VK_F9}, {"f10", VK_F10}, {"f11", VK_F11}, {"f12", VK_F12},
    {"left", VK_LEFT}, {"right", VK_RIGHT}, {"up", VK_UP}, {"down", VK_DOWN},
    {"home", VK_HOME}, {"end", VK_END}, {"pageup", VK_PRIOR}, {"pagedown", VK_NEXT},
    {"enter", VK_RETURN}, {"escape", VK_ESCAPE}, {"tab", VK_TAB}, {"space", VK_SPACE},
    {"backspace", VK_BACK}, {"delete", VK_DELETE},
  };
  for (auto key : keys) {
    if (key.name == name) return key.code;
  }
  return 0;
}

bool AltKey(WORD key) {
  return (key >= 'A' && key <= 'Z') || (key >= '0' && key <= '9') ||
         (key >= VK_LEFT && key <= VK_DOWN) || key == VK_RETURN || key == VK_BACK;
}

INPUT KeyEvent(WORD key, DWORD flags) {
  INPUT event{};
  event.type = INPUT_KEYBOARD;
  event.ki.wVk = key;
  if ((key >= VK_PRIOR && key <= VK_DOWN) || key == VK_DELETE) flags |= KEYEVENTF_EXTENDEDKEY;
  event.ki.dwFlags = flags;
  return event;
}

std::string Press(const Target& target, string_view chord) {
  bool ctrl = false, alt = false, shift = false;
  for (auto split = chord.find('+'); split != chord.npos; split = chord.find('+')) {
    auto modifier = chord.substr(0, split);
    if (modifier == "ctrl" && !ctrl) ctrl = true;
    else if (modifier == "shift" && !shift) shift = true;
    else if (modifier == "alt" && !alt) alt = true;
    else return invalid;
    chord.remove_prefix(split + 1);
  }
  WORD key = KeyCode(chord);
  if (!ctrl && !shift && !alt && chord == "alt") key = VK_MENU;
  if (!key || (ctrl && key == VK_ESCAPE) || (alt && (ctrl || shift || !AltKey(key))))
    return invalid;

  INPUT batch[6]{};
  UINT count = 0;
  if (ctrl) batch[count++] = KeyEvent(VK_CONTROL, 0);
  if (shift) batch[count++] = KeyEvent(VK_SHIFT, 0);
  if (alt) batch[count++] = KeyEvent(VK_MENU, 0);
  batch[count++] = KeyEvent(key, 0);
  batch[count++] = KeyEvent(key, KEYEVENTF_KEYUP);
  if (alt) batch[count++] = KeyEvent(VK_MENU, KEYEVENTF_KEYUP);
  if (shift) batch[count++] = KeyEvent(VK_SHIFT, KEYEVENTF_KEYUP);
  if (ctrl) batch[count++] = KeyEvent(VK_CONTROL, KEYEVENTF_KEYUP);
  bool navigation = (key >= VK_LEFT && key <= VK_DOWN) || key == VK_RETURN || key == VK_ESCAPE;
  auto action = count == 2 && navigation ? Action::MenuKey : Action::Key;
  if (Held(key) || !Ready(target, action)) return inactive;
  return Send(batch, count) ? "ok" : failed;
}

bool Coordinate(string_view text, LONG& value) {
  if (text.empty() || text.front() < '0' || text.front() > '9') return false;
  auto end = text.data() + text.size();
  auto result = std::from_chars(text.data(), end, value);
  return result.ec == std::errc{} && result.ptr == end && value <= 65535;
}

bool PointInWindow(HWND window, POINT offset, POINT& point) {
  RECT bounds;
  if (!GetWindowRect(window, &bounds) ||
      offset.x >= static_cast<long long>(bounds.right) - bounds.left ||
      offset.y >= static_cast<long long>(bounds.bottom) - bounds.top) return false;
  point = {bounds.left + offset.x, bounds.top + offset.y};
  return true;
}

std::string Click(const Target& target, string_view action, string_view args) {
  auto split = args.find(' ');
  POINT offset{}, point{};
  if (split == args.npos || !Coordinate(args.substr(0, split), offset.x) ||
      !Coordinate(args.substr(split + 1), offset.y)) return invalid;
  if (!Ready(target, Action::Click)) return inactive;
  if (!PointInWindow(target.window, offset, point)) return obscured;
  HWND hit = WindowFromPhysicalPoint(point);
  if (!BelongsTo(target, hit) || GetForegroundWindow() != target.window ||
      !SetPhysicalCursorPos(point.x, point.y)) return obscured;

  INPUT pair[2]{};
  pair[0].type = pair[1].type = INPUT_MOUSE;
  pair[0].mi.dwFlags = action == "right" ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
  pair[1].mi.dwFlags = action == "right" ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP;
  // Moving the pointer or the first click can change the recipient. Recheck
  // both the window-relative position and the actual cursor before each pair.
  int clicks = action == "double" ? 2 : 1;
  for (int i = 0; i < clicks; ++i) {
    POINT current{}, cursor{};
    if (!Ready(target, Action::Click) || !PointInWindow(target.window, offset, current) ||
        current.x != point.x || current.y != point.y ||
        !GetPhysicalCursorPos(&cursor) || cursor.x != point.x || cursor.y != point.y ||
        WindowFromPhysicalPoint(point) != hit || !BelongsTo(target, hit) ||
        GetForegroundWindow() != target.window)
      return i == 0 ? obscured : "Sent one click. Check the window before continuing.";
    if (!Send(pair, 2)) return failed;
  }
  return "ok";
}
}  // namespace

std::string PerformInput(const std::string& command) {
  auto target = input::ActiveTarget();
  if (!target) return "Control ended. Stop sending input.";
  string_view text = command;
  auto split = text.find(' ');
  if (split == text.npos) return invalid;
  auto action = text.substr(0, split);
  auto args = text.substr(split + 1);
  if (action == "press") return Press(*target, args);
  if (action == "click" || action == "double" || action == "right") return Click(*target, action, args);
  return invalid;
}
