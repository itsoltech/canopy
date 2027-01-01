#pragma once

#include <windows.h>
#include <string>

struct Target {
  HWND window;
  DWORD pid;
  unsigned long long created;
  std::wstring app;
};

bool IdentifyTarget(HWND window, Target& result);
bool BeginControl(const Target& target);
bool StillControlling();
std::string PerformInput(const std::string& command);
void EndControl();

namespace input {
const Target* ActiveTarget();
}
