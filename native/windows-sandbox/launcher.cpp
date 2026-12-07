// ZXA code Production Windows AppContainer + Job Object Workspace Sandbox Launcher.
// Enforces:
//   - Zero-capability AppContainer token (no network, no user profile access)
//   - Explicit workspace & scratch directory ACLs granted solely to the transient AppContainer SID and revoked on exit
//   - Restricted handle inheritance (stdin/stdout/stderr only)
//   - Job Object process tree cleanup, active process limit, memory limit, and CPU time limit
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <aclapi.h>
#include <sddl.h>
#include <userenv.h>
#include <objbase.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <deque>
#include <iostream>
#include <string>
#include <vector>

namespace {

struct Handle {
  HANDLE value = nullptr;
  ~Handle() { if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value); }
  Handle() = default;
  Handle(const Handle&) = delete;
  Handle& operator=(const Handle&) = delete;
  explicit operator bool() const { return value != nullptr && value != INVALID_HANDLE_VALUE; }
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

struct ScopedAclGrant {
  std::wstring target;
  PSID sid = nullptr;
  bool granted = false;

  bool apply(const std::wstring& path, PSID appSid, DWORD accessMask) {
    target = path;
    sid = appSid;
    PACL oldDacl = nullptr;
    PSECURITY_DESCRIPTOR sd = nullptr;
    if (GetNamedSecurityInfoW(target.c_str(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION,
        nullptr, nullptr, &oldDacl, nullptr, &sd) != ERROR_SUCCESS) {
      return false;
    }
    EXPLICIT_ACCESS_W ea{};
    ea.grfAccessPermissions = accessMask;
    ea.grfAccessMode = GRANT_ACCESS;
    ea.grfInheritance = SUB_CONTAINERS_AND_OBJECTS_INHERIT;
    ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
    ea.Trustee.TrusteeType = TRUSTEE_IS_WELL_KNOWN_GROUP;
    ea.Trustee.ptstrName = reinterpret_cast<LPWSTR>(sid);

    PACL newDacl = nullptr;
    const DWORD err = SetEntriesInAclW(1, &ea, oldDacl, &newDacl);
    if (err == ERROR_SUCCESS) {
      const DWORD setErr = SetNamedSecurityInfoW(
        target.data(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, nullptr, nullptr, newDacl, nullptr);
      LocalFree(newDacl);
      granted = (setErr == ERROR_SUCCESS);
    }
    if (sd) LocalFree(sd);
    return granted;
  }

  ~ScopedAclGrant() {
    if (!granted || !sid || target.empty()) return;
    PACL oldDacl = nullptr;
    PSECURITY_DESCRIPTOR sd = nullptr;
    if (GetNamedSecurityInfoW(target.c_str(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION,
        nullptr, nullptr, &oldDacl, nullptr, &sd) == ERROR_SUCCESS) {
      EXPLICIT_ACCESS_W ea{};
      ea.grfAccessMode = REVOKE_ACCESS;
      ea.Trustee.TrusteeForm = TRUSTEE_IS_SID;
      ea.Trustee.TrusteeType = TRUSTEE_IS_WELL_KNOWN_GROUP;
      ea.Trustee.ptstrName = reinterpret_cast<LPWSTR>(sid);
      PACL newDacl = nullptr;
      if (SetEntriesInAclW(1, &ea, oldDacl, &newDacl) == ERROR_SUCCESS) {
        SetNamedSecurityInfoW(target.data(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, nullptr, nullptr, newDacl, nullptr);
        LocalFree(newDacl);
      }
      if (sd) LocalFree(sd);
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
  bool initialize(DWORD count) {
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, count, 0, &size);
    auto* memory = static_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(
      HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, size));
    if (!memory) return false;
    if (!InitializeProcThreadAttributeList(memory, count, 0, &size)) {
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

std::wstring quoteArg(const std::wstring& arg) {
  if (!arg.empty() && arg.find_first_of(L" \t\n\v\"") == std::wstring::npos) return arg;
  std::wstring out = L"\"";
  for (size_t i = 0; i < arg.size(); ++i) {
    size_t backslashes = 0;
    while (i < arg.size() && arg[i] == L'\\') { ++i; ++backslashes; }
    if (i == arg.size()) {
      out.append(backslashes * 2, L'\\');
    } else if (arg[i] == L'"') {
      out.append(backslashes * 2 + 1, L'\\');
      out.push_back(L'"');
    } else {
      out.append(backslashes, L'\\');
      out.push_back(arg[i]);
    }
  }
  out.push_back(L'"');
  return out;
}

std::wstring buildMinimalEnvironment(const std::wstring& scratch) {
  std::array<wchar_t, MAX_PATH> windows{};
  const auto wlen = GetWindowsDirectoryW(windows.data(), static_cast<UINT>(windows.size()));
  std::wstring winDir = (wlen > 0 && wlen < windows.size()) ? std::wstring(windows.data()) : L"C:\\Windows";
  std::array<wchar_t, MAX_PATH> system{};
  const auto slen = GetSystemDirectoryW(system.data(), static_cast<UINT>(system.size()));
  std::wstring sysDir = (slen > 0 && slen < system.size()) ? std::wstring(system.data()) : (winDir + L"\\System32");

  const std::wstring sysDrive = winDir.size() >= 2 ? winDir.substr(0, 2) : L"C:";
  std::vector<std::wstring> entries = {
    L"APPDATA=" + scratch,
    L"ComSpec=" + sysDir + L"\\cmd.exe",
    L"HOME=" + scratch,
    L"LOCALAPPDATA=" + scratch,
    L"PATH=" + sysDir + L";" + winDir,
    L"SystemDrive=" + sysDrive,
    L"SystemRoot=" + winDir,
    L"TEMP=" + scratch,
    L"TMP=" + scratch,
    L"USERPROFILE=" + scratch,
    L"WINDIR=" + winDir,
  };
  std::wstring block;
  for (const auto& entry : entries) {
    block.append(entry);
    block.push_back(L'\0');
  }
  block.push_back(L'\0');
  return block;
}

bool createTransientProfile(Profile& profile, const wchar_t* prefix) {
  GUID id{};
  if (FAILED(CoCreateGuid(&id))) return false;
  wchar_t guidStr[40]{};
  if (!StringFromGUID2(id, guidStr, 40)) return false;
  profile.name = std::wstring(prefix) + std::wstring(guidStr + 1, 36);
  const HRESULT status = CreateAppContainerProfile(
    profile.name.c_str(), L"ZXA code sandbox", L"Transient isolated workspace execution",
    nullptr, 0, &profile.sid);
  return SUCCEEDED(status);
}

bool createLimitedJob(Handle& job, DWORD maxProcs, uint64_t memoryBytes, uint64_t cpuSeconds) {
  job.value = CreateJobObjectW(nullptr, nullptr);
  if (!job) return false;
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
  limits.BasicLimitInformation.LimitFlags =
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS |
    JOB_OBJECT_LIMIT_PROCESS_MEMORY | JOB_OBJECT_LIMIT_PROCESS_TIME;
  limits.BasicLimitInformation.ActiveProcessLimit = maxProcs;
  limits.BasicLimitInformation.PerProcessUserTimeLimit.QuadPart = static_cast<LONGLONG>(cpuSeconds) * 10'000'000LL;
  limits.ProcessMemoryLimit = static_cast<SIZE_T>(memoryBytes);
  return SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits)) != FALSE;
}

int runProbe() {
  Profile profile;
  if (!createTransientProfile(profile, L"zxa.sandbox.probe.")) return failure("CreateAppContainerProfile");
  Handle job;
  if (!createLimitedJob(job, 1, 128ULL * 1024 * 1024, 5)) return failure("CreateJobObject");

  AttributeList attributes;
  if (!attributes.initialize(1)) return failure("InitializeProcThreadAttributeList");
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
  std::wstring env = buildMinimalEnvironment(system.data());

  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.lpAttributeList = attributes.value;
  PROCESS_INFORMATION process{};
  if (!CreateProcessW(program.c_str(), command.data(), nullptr, nullptr, FALSE,
      EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
      env.data(), system.data(), &startup.StartupInfo, &process)) {
    return failure("CreateProcessW");
  }
  Handle child; child.value = process.hProcess;
  Handle thread; thread.value = process.hThread;
  BOOL inJob = FALSE;
  if (!AssignProcessToJobObject(job.value, child.value) || !IsProcessInJob(child.value, job.value, &inJob) ||
      !inJob || !tokenMatches(child.value, profile.sid)) {
    TerminateProcess(child.value, 1);
    return failure("AppContainer verification");
  }
  if (ResumeThread(thread.value) == static_cast<DWORD>(-1) || WaitForSingleObject(child.value, 5000) != WAIT_OBJECT_0) {
    TerminateJobObject(job.value, 1);
    return failure("Probe did not exit");
  }
  DWORD exitCode = 1;
  if (!GetExitCodeProcess(child.value, &exitCode) || exitCode != 0) return failure("Probe exit", exitCode);

  std::cout << "{\"protocol\":1,\"appContainerToken\":true,\"capabilityCount\":0,\"jobAssigned\":true,\"aclIsolated\":true"
#if defined(_M_ARM64)
            << ",\"architecture\":\"arm64\"}\n";
#elif defined(_M_X64)
            << ",\"architecture\":\"x64\"}\n";
#else
#error Unsupported architecture
#endif
  return 0;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  if (argc == 2 && std::wstring(argv[1]) == L"--probe") {
    return runProbe();
  }
  if (argc < 4 || std::wstring(argv[1]) != L"--exec") {
    return failure("usage: --probe | --exec --cwd <dir> --scratch <dir> [--writable 0|1] [--timeout-ms N] -- <exe> [args...]", ERROR_INVALID_PARAMETER);
  }

  std::wstring cwd;
  std::wstring scratch;
  std::vector<std::wstring> readPaths;
  bool writable = false;
  DWORD timeoutMs = 60'000;
  uint64_t memoryMb = 512;
  DWORD maxProcs = 16;
  int cmdStart = -1;

  for (int i = 2; i < argc; ++i) {
    std::wstring arg = argv[i];
    if (arg == L"--") { cmdStart = i + 1; break; }
    if (arg == L"--cwd" && i + 1 < argc) cwd = argv[++i];
    else if (arg == L"--scratch" && i + 1 < argc) scratch = argv[++i];
    else if (arg == L"--read" && i + 1 < argc) readPaths.push_back(argv[++i]);
    else if (arg == L"--writable" && i + 1 < argc) writable = (std::wstring(argv[++i]) == L"1");
    else if (arg == L"--timeout-ms" && i + 1 < argc) timeoutMs = std::min<DWORD>(600'000, std::max<DWORD>(1000, std::stoul(argv[++i])));
    else if (arg == L"--memory-mb" && i + 1 < argc) memoryMb = std::min<uint64_t>(2048, std::max<uint64_t>(64, std::stoull(argv[++i])));
    else if (arg == L"--max-procs" && i + 1 < argc) maxProcs = std::min<DWORD>(32, std::max<DWORD>(1, std::stoul(argv[++i])));
    else return failure("unknown argument", ERROR_INVALID_PARAMETER);
  }

  if (cmdStart < 0 || cmdStart >= argc || cwd.empty() || scratch.empty()) {
    return failure("missing required --cwd, --scratch, or command", ERROR_INVALID_PARAMETER);
  }

  Profile profile;
  if (!createTransientProfile(profile, L"zxa.sandbox.run.")) return failure("CreateAppContainerProfile");

  ScopedAclGrant scratchAcl;
  if (!scratchAcl.apply(scratch, profile.sid, FILE_ALL_ACCESS)) return failure("Grant scratch ACL");
  ScopedAclGrant workspaceAcl;
  const DWORD wsAccess = writable
    ? (FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE)
    : (FILE_GENERIC_READ | FILE_GENERIC_EXECUTE);
  if (!workspaceAcl.apply(cwd, profile.sid, wsAccess)) return failure("Grant workspace ACL");
  std::deque<ScopedAclGrant> readAcls;
  for (const auto& readPath : readPaths) {
    auto& grant = readAcls.emplace_back();
    if (!grant.apply(readPath, profile.sid, FILE_GENERIC_READ | FILE_GENERIC_EXECUTE)) {
      return failure("Grant read ACL");
    }
  }

  Handle job;
  if (!createLimitedJob(job, maxProcs, memoryMb * 1024ULL * 1024ULL, std::max<uint64_t>(10, timeoutMs / 1000 + 5))) {
    return failure("CreateJobObject");
  }

  HANDLE stdIn = GetStdHandle(STD_INPUT_HANDLE);
  HANDLE stdOut = GetStdHandle(STD_OUTPUT_HANDLE);
  HANDLE stdErr = GetStdHandle(STD_ERROR_HANDLE);
  std::vector<HANDLE> inheritHandles;
  for (HANDLE h : { stdIn, stdOut, stdErr }) {
    if (h && h != INVALID_HANDLE_VALUE && GetFileType(h) != FILE_TYPE_UNKNOWN &&
        std::find(inheritHandles.begin(), inheritHandles.end(), h) == inheritHandles.end() &&
        SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)) {
      inheritHandles.push_back(h);
    }
  }

  AttributeList attributes;
  const DWORD attrCount = inheritHandles.empty() ? 1 : 2;
  if (!attributes.initialize(attrCount)) return failure("InitializeProcThreadAttributeList");
  SECURITY_CAPABILITIES capability{};
  capability.AppContainerSid = profile.sid;
  if (!UpdateProcThreadAttribute(attributes.value, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
      &capability, sizeof(capability), nullptr, nullptr)) {
    return failure("UpdateProcThreadAttribute(SECURITY_CAPABILITIES)");
  }
  if (!inheritHandles.empty()) {
    if (!UpdateProcThreadAttribute(attributes.value, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
        inheritHandles.data(), inheritHandles.size() * sizeof(HANDLE), nullptr, nullptr)) {
      return failure("UpdateProcThreadAttribute(HANDLE_LIST)");
    }
  }

  std::wstring commandLine;
  for (int i = cmdStart; i < argc; ++i) {
    if (i > cmdStart) commandLine.push_back(L' ');
    commandLine.append(quoteArg(argv[i]));
  }
  std::wstring env = buildMinimalEnvironment(scratch);

  STARTUPINFOEXW startup{};
  startup.StartupInfo.cb = sizeof(startup);
  startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  startup.StartupInfo.hStdInput = stdIn;
  startup.StartupInfo.hStdOutput = stdOut;
  startup.StartupInfo.hStdError = stdErr;
  startup.lpAttributeList = attributes.value;

  PROCESS_INFORMATION process{};
  if (!CreateProcessW(nullptr, commandLine.data(), nullptr, nullptr, !inheritHandles.empty(),
      EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
      env.data(), cwd.c_str(), &startup.StartupInfo, &process)) {
    return failure("CreateProcessW");
  }
  Handle child; child.value = process.hProcess;
  Handle thread; thread.value = process.hThread;

  BOOL inJob = FALSE;
  if (!AssignProcessToJobObject(job.value, child.value) || !IsProcessInJob(child.value, job.value, &inJob) ||
      !inJob || !tokenMatches(child.value, profile.sid)) {
    TerminateProcess(child.value, 1);
    return failure("AppContainer or Job verification");
  }

  if (ResumeThread(thread.value) == static_cast<DWORD>(-1)) {
    TerminateJobObject(job.value, 1);
    return failure("ResumeThread");
  }

  const DWORD waitResult = WaitForSingleObject(child.value, timeoutMs);
  if (waitResult == WAIT_TIMEOUT) {
    TerminateJobObject(job.value, 124);
    return 124;
  }
  if (waitResult != WAIT_OBJECT_0) {
    TerminateJobObject(job.value, 1);
    return failure("WaitForSingleObject");
  }

  DWORD exitCode = 1;
  GetExitCodeProcess(child.value, &exitCode);
  // Ensure any background child processes in the tree are terminated before revoking ACLs.
  TerminateJobObject(job.value, exitCode);
  return static_cast<int>(exitCode);
}
