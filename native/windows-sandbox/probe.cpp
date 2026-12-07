// Verifies the Windows primitives used by a future workspace launcher.
// This program runs only a fixed Windows fixture. It accepts no commands.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <sddl.h>
#include <userenv.h>
#include <objbase.h>

#include <array>
#include <iostream>
#include <string>
#include <vector>

namespace {
struct Handle {
  HANDLE value = nullptr;
  ~Handle() { if (value) CloseHandle(value); }
  Handle() = default;
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  explicit operator bool() const { return value != nullptr; }
};

struct Profile {
  std::wstring name;
  PSID sid = nullptr;
  ~Profile() {
    if (sid) {
      FreeSid(sid);
      DeleteAppContainerProfile(name.c_str());
    }
  }
};

struct AttributeList {
  LPPROC_THREAD_ATTRIBUTE_LIST value = nullptr;
  ~AttributeList() {
    if (value) {
      DeleteProcThreadAttributeList(value);
      HeapFree(GetProcessHeap(), 0, value);
    }
  }
  bool initialize() {
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    auto* memory = static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(
      HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, size));
    if (!memory) return false;
    if (!InitializeProcThreadAttributeList(memory, 1, 0, &size)) {
      HeapFree(GetProcessHeap(), 0, memory);
      return false;
    }
    value = memory;
    return true;
  }
};

int failure(const char* operation, DWORD error = GetLastError()) {
  std::cerr << operation << " failed (" << error << ")\n";
  return 1;
}

bool tokenMatches(HANDLE process, PSID expected) {
  Handle token;
  if (!OpenProcessToken(process, TOKEN_QUERY, &token.value)) return false;
  DWORD count = 0;
  DWORD appContainer = 0;
  if (!GetTokenInformation(token.value, TokenIsAppContainer, &appContainer, sizeof(appContainer), &count) ||
      appContainer != 1) return false;

  GetTokenInformation(token.value, TokenAppContainerSid, nullptr, 0, &count);
  if (!count || count > 65536) return false;
  std::vector<BYTE> sidBytes(count);
  if (!GetTokenInformation(token.value, TokenAppContainerSid, sidBytes.data(), count, &count)) return false;
  const auto* sid = reinterpret_cast<const TOKEN_APPCONTAINER_INFORMATION*>(sidBytes.data());
  if (!sid->TokenAppContainer || !EqualSid(expected, sid->TokenAppContainer)) return false;

  GetTokenInformation(token.value, TokenCapabilities, nullptr, 0, &count);
  if (!count || count > 65536) return false;
  std::vector<BYTE> capabilities(count);
  if (!GetTokenInformation(token.value, TokenCapabilities, capabilities.data(), count, &count)) return false;
  return reinterpret_cast<const TOKEN_GROUPS*>(capabilities.data())->GroupCount == 0;
}
}  // namespace

int main(int argc, char**) {
  if (argc != 1) return failure("unexpected probe arguments", ERROR_INVALID_PARAMETER);
  GUID id{};
  if (FAILED(CoCreateGuid(&id))) return failure("CoCreateGuid");
  wchar_t name[40]{};
  if (!StringFromGUID2(id, name, 40)) return failure("StringFromGUID2");
  Profile profile;
  profile.name = L"zxa.sandbox.probe." + std::wstring(name + 1, 36);
  const HRESULT status = CreateAppContainerProfile(
    profile.name.c_str(), L"ZXA sandbox verification fixture", L"Temporary probe", nullptr, 0, &profile.sid);
  if (FAILED(status)) return failure("CreateAppContainerProfile", static_cast<DWORD>(status));

  Handle job;
  job.value = CreateJobObjectW(nullptr, nullptr);
  if (!job) return failure("CreateJobObjectW");
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags =
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS |
    JOB_OBJECT_LIMIT_PROCESS_MEMORY | JOB_OBJECT_LIMIT_PROCESS_TIME;
  limits.BasicLimitInformation.ActiveProcessLimit = 1;
  limits.BasicLimitInformation.PerProcessUserTimeLimit.QuadPart = 5LL * 10'000'000LL;
  limits.ProcessMemoryLimit = 128ULL * 1024 * 1024;
  if (!SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
    return failure("SetInformationJobObject");
  }

  AttributeList attributes;
  if (!attributes.initialize()) return failure("InitializeProcThreadAttributeList");
  SECURITY_CAPABILITIES capability{};
  capability.AppContainerSid = profile.sid;
  if (!UpdateProcThreadAttribute(attributes.value, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
      &capability, sizeof(capability), nullptr, nullptr)) {
    return failure("UpdateProcThreadAttribute");
  }

  std::array<wchar_t, MAX_PATH> system{};
  const auto length = GetSystemDirectoryW(system.data(), static_cast<UINT>(system.size()));
  if (!length || length >= system.size()) return failure("GetSystemDirectoryW");
  const auto program = std::wstring(system.data()) + L"\\cmd.exe";
  std::wstring command = L"\"" + program + L"\" /d /q /c exit 0";
  std::array<wchar_t, MAX_PATH> windows{};
  const auto windowsLength = GetWindowsDirectoryW(windows.data(), static_cast<UINT>(windows.size()));
  if (!windowsLength || windowsLength >= windows.size()) return failure("GetWindowsDirectoryW");
  const std::wstring winDir(windows.data());
  const std::wstring sysDir(system.data());
  const std::wstring sysDrive = winDir.size() >= 2 ? winDir.substr(0, 2) : L"C:";
  std::vector<std::wstring> envEntries = {
    L"APPDATA=" + sysDir,
    L"ComSpec=" + program,
    L"LOCALAPPDATA=" + sysDir,
    L"PATH=" + sysDir + L";" + winDir,
    L"SystemDrive=" + sysDrive,
    L"SystemRoot=" + winDir,
    L"TEMP=" + sysDir,
    L"TMP=" + sysDir,
    L"USERPROFILE=" + sysDir,
    L"WINDIR=" + winDir,
  };
  std::wstring environment;
  for (const auto& entry : envEntries) {
    environment.append(entry);
    environment.push_back(L'\0');
  }
  environment.push_back(L'\0');
  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.lpAttributeList = attributes.value;
  PROCESS_INFORMATION process{};
  if (!CreateProcessW(program.c_str(), command.data(), nullptr, nullptr, FALSE,
      EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
      environment.data(), system.data(), &startup.StartupInfo, &process)) {
    return failure("CreateProcessW");
  }
  Handle child;
  child.value = process.hProcess;
  Handle thread;
  thread.value = process.hThread;
  BOOL inJob = FALSE;
  if (!AssignProcessToJobObject(job.value, child.value) || !IsProcessInJob(child.value, job.value, &inJob) ||
      !inJob || !tokenMatches(child.value, profile.sid)) {
    const auto error = GetLastError();
    TerminateProcess(child.value, 1);
    return failure("AppContainer token or job verification", error);
  }
  if (ResumeThread(thread.value) == static_cast<DWORD>(-1) || WaitForSingleObject(child.value, 5000) != WAIT_OBJECT_0) {
    TerminateJobObject(job.value, 1);
    return failure("Sandbox fixture did not exit");
  }
  DWORD exitCode = 1;
  if (!GetExitCodeProcess(child.value, &exitCode) || exitCode != 0) return failure("Sandbox fixture", exitCode);

  std::cout << "{\"protocol\":1,\"appContainerToken\":true,\"capabilityCount\":0,\"jobAssigned\":true"
#if defined(_M_ARM64)
            << ",\"architecture\":\"arm64\"}\n";
#elif defined(_M_X64)
            << ",\"architecture\":\"x64\"}\n";
#else
#error Unsupported architecture
#endif
}
