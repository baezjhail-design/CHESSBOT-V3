#pragma once
// Marco mínimo de pruebas: sin dependencias, funciona igual en la Pi y en CI.
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <string>
#include <vector>

namespace check {
struct Case {
  std::string name;
  std::function<void()> body;
};
inline std::vector<Case>& cases() {
  static std::vector<Case> c;
  return c;
}
inline int& failures() {
  static int f = 0;
  return f;
}
struct Reg {
  Reg(const char* n, std::function<void()> b) { cases().push_back({n, std::move(b)}); }
};
inline int runAll(const char* suite) {
  int ran = 0;
  for (auto& c : cases()) {
    const int before = failures();
    c.body();
    ++ran;
    std::printf("[%s] %s\n", failures() == before ? " ok " : "FAIL", c.name.c_str());
  }
  std::printf("%s: %d pruebas, %d fallos\n", suite, ran, failures());
  return failures() == 0 ? 0 : 1;
}
}  // namespace check

#define TEST(name) \
  static void name(); \
  static check::Reg reg_##name(#name, name); \
  static void name()
#define CHECK(cond) \
  do { if (!(cond)) { ++check::failures(); std::printf("  %s:%d: CHECK(%s)\n", __FILE__, __LINE__, #cond); } } while (0)
#define CHECK_EQ(a, b) \
  do { auto _a = (a); auto _b = (b); if (!(_a == _b)) { ++check::failures(); std::printf("  %s:%d: CHECK_EQ(%s, %s)\n", __FILE__, __LINE__, #a, #b); } } while (0)
