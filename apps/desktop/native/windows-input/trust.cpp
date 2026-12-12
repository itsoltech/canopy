#include "trust.h"

#include <wintrust.h>
#include <softpub.h>
#include <wincrypt.h>

namespace {
std::wstring Image(HANDLE process) {
  std::wstring path(32768, L'\0');
  auto size = static_cast<DWORD>(path.size());
  if (!QueryFullProcessImageNameW(process, 0, path.data(), &size)) return {};
  path.resize(size);
  return path;
}

bool Publisher(HANDLE state) {
  auto data = WTHelperProvDataFromStateData(state);
  auto signer = data ? WTHelperGetProvSignerFromChain(data, 0, FALSE, 0) : nullptr;
  auto cert = signer ? WTHelperGetProvCertFromChain(signer, 0) : nullptr;
  wchar_t name[256]{};
  return cert && cert->pCert &&
      CertGetNameStringW(cert->pCert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, nullptr, name, 256) > 1 &&
      wcscmp(name, L"IT SOL SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ") == 0;
}
}  // namespace

// Both roles must be the same signed release executable. No unsigned development fallback.
std::wstring TrustedImage() {
  auto image = Image(GetCurrentProcess());
  if (image.empty()) return {};
  WINTRUST_FILE_INFO file{};
  file.cbStruct = sizeof(file);
  file.pcwszFilePath = image.c_str();
  WINTRUST_DATA data{};
  data.cbStruct = sizeof(data);
  data.dwUIChoice = WTD_UI_NONE;
  data.fdwRevocationChecks = WTD_REVOKE_WHOLECHAIN;
  data.dwUnionChoice = WTD_CHOICE_FILE;
  data.pFile = &file;
  data.dwStateAction = WTD_STATEACTION_VERIFY;
  data.dwProvFlags = WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT;
  GUID policy = WINTRUST_ACTION_GENERIC_VERIFY_V2;
  bool trusted = WinVerifyTrust(nullptr, &policy, &data) == ERROR_SUCCESS && Publisher(data.hWVTStateData);
  data.dwStateAction = WTD_STATEACTION_CLOSE;
  WinVerifyTrust(nullptr, &policy, &data);
  return trusted ? image : std::wstring{};
}

HANDLE OpenLauncher(DWORD pid, const std::wstring& image) {
  DWORD own, peer;
  if (!ProcessIdToSessionId(GetCurrentProcessId(), &own) ||
      !ProcessIdToSessionId(pid, &peer) || own != peer) return nullptr;
  HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid);
  if (!process) return nullptr;
  if (Image(process) == image) return process;
  CloseHandle(process);
  return nullptr;
}

bool IsAdministrator() {
  SID_IDENTIFIER_AUTHORITY authority = SECURITY_NT_AUTHORITY;
  PSID admins;
  if (!AllocateAndInitializeSid(&authority, 2, SECURITY_BUILTIN_DOMAIN_RID, DOMAIN_ALIAS_RID_ADMINS,
                                0, 0, 0, 0, 0, 0, &admins)) return false;
  BOOL member = FALSE;
  bool ok = CheckTokenMembership(nullptr, admins, &member);
  FreeSid(admins);
  return ok && member;
}
