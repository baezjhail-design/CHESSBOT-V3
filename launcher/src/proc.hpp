// ChessBot launcher - proceso hijo (--server) con grupo propio y limpieza al salir.
#pragma once

#include <chrono>
#include <string>
#include <thread>

#include "core.hpp"
#include "log.hpp"

#ifdef _WIN32
#include <windows.h>
#else
#include <csignal>
#include <fcntl.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace cb {

class Child {
 public:
  ~Child() { kill_tree(); }

  // Lanza `cmd` con stdout/stderr hacia `out_log`. Devuelve "" o el motivo del fallo.
  std::string start(const std::string &cmd, const fs::path &out_log, const fs::path &cwd = {}) {
#ifdef _WIN32
    SECURITY_ATTRIBUTES sa{sizeof sa, nullptr, TRUE};
    HANDLE h = CreateFileA(out_log.string().c_str(), FILE_APPEND_DATA,
                           FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, CREATE_ALWAYS,
                           FILE_ATTRIBUTE_NORMAL, nullptr);
    STARTUPINFOA si{};
    si.cb = sizeof si;
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdOutput = si.hStdError = h;
    si.hStdInput = INVALID_HANDLE_VALUE;
    PROCESS_INFORMATION pi{};
    std::string line = cmd;  // CreateProcess puede modificar el búfer
    // Un trabajo con KILL_ON_JOB_CLOSE mata el árbol entero al cerrar el launcher.
    job_ = CreateJobObjectA(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION li{};
    li.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    SetInformationJobObject(job_, JobObjectExtendedLimitInformation, &li, sizeof li);
    BOOL ok = CreateProcessA(nullptr, &line[0], nullptr, nullptr, TRUE,
                             CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP, nullptr,
                             cwd.empty() ? nullptr : cwd.string().c_str(), &si, &pi);
    DWORD err = GetLastError();
    if (h != INVALID_HANDLE_VALUE) CloseHandle(h);
    if (!ok) return "no se pudo ejecutar (error " + std::to_string(err) + ")";
    AssignProcessToJobObject(job_, pi.hProcess);
    proc_ = pi.hProcess;
    CloseHandle(pi.hThread);
    return "";
#else
    auto argv_s = split_command(cmd);
    if (argv_s.empty()) return "comando vacío";
    std::vector<char *> argv;
    for (auto &a : argv_s) argv.push_back(&a[0]);
    argv.push_back(nullptr);
    int fd = open(out_log.c_str(), O_WRONLY | O_CREAT | O_TRUNC, 0644);
    pid_t parent = getpid();
    pid_t p = fork();
    if (p < 0) { if (fd >= 0) close(fd); return "fork falló"; }
    if (p == 0) {
      setsid();  // grupo de procesos propio: killpg lo alcanza todo
      prctl(PR_SET_PDEATHSIG, SIGTERM);
      if (getppid() != parent) _exit(127);
      if (!cwd.empty() && chdir(cwd.c_str()) != 0) _exit(126);
      int nul = open("/dev/null", O_RDONLY);
      if (nul >= 0) dup2(nul, 0);
      if (fd >= 0) { dup2(fd, 1); dup2(fd, 2); }
      execvp(argv[0], argv.data());
      dprintf(2, "no se pudo ejecutar '%s'\n", argv[0]);
      _exit(127);
    }
    if (fd >= 0) close(fd);
    pid_ = p;
    return "";
#endif
  }

  bool alive() {
#ifdef _WIN32
    return proc_ && WaitForSingleObject(proc_, 0) == WAIT_TIMEOUT;
#else
    if (pid_ <= 0) return false;
    int st;
    pid_t r = waitpid(pid_, &st, WNOHANG);
    if (r == pid_ || r < 0) { pid_ = -1; return false; }
    return true;
#endif
  }

  // Termina al hijo y a todo su grupo (SIGTERM, y SIGKILL tras 2 s).
  void kill_tree() {
#ifdef _WIN32
    if (job_) { TerminateJobObject(job_, 1); CloseHandle(job_); job_ = nullptr; }
    if (proc_) { CloseHandle(proc_); proc_ = nullptr; }
#else
    if (pid_ <= 0) return;
    pid_t g = pid_;
    ::kill(-g, SIGTERM);
    for (int i = 0; i < 40; ++i) {
      int st;
      if (waitpid(g, &st, WNOHANG) != 0) break;
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
    ::kill(-g, SIGKILL);  // por si algún nieto ignoró SIGTERM
    int st;
    waitpid(g, &st, WNOHANG);
    pid_ = -1;
#endif
  }

 private:
#ifdef _WIN32
  HANDLE proc_ = nullptr, job_ = nullptr;
#else
  pid_t pid_ = -1;
#endif
};

}  // namespace cb
