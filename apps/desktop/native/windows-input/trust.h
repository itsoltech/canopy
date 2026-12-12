#pragma once
#include <windows.h>
#include <string>

std::wstring TrustedImage();
HANDLE OpenLauncher(DWORD pid, const std::wstring& image);
bool IsAdministrator();
