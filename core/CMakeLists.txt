cmake_minimum_required(VERSION 3.16)
project(chessbot-core VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

find_package(Threads REQUIRED)
find_package(nlohmann_json 3.9 REQUIRED)

# Biblioteca: toda la lógica, sin main. La usan el ejecutable y las pruebas.
file(GLOB_RECURSE CORE_SOURCES CONFIGURE_DEPENDS src/*.cpp)
list(FILTER CORE_SOURCES EXCLUDE REGEX "src/main\\.cpp$")
add_library(chessbot_lib STATIC ${CORE_SOURCES})
target_include_directories(chessbot_lib PUBLIC include)
target_compile_options(chessbot_lib PRIVATE -Wall -Wextra -Wpedantic)
target_link_libraries(chessbot_lib PUBLIC nlohmann_json::nlohmann_json Threads::Threads)

add_executable(chessbot-core src/main.cpp)
target_link_libraries(chessbot-core PRIVATE chessbot_lib)
target_compile_options(chessbot-core PRIVATE -Wall -Wextra -Wpedantic)
# Runtime de C++ enlazado dentro del ejecutable: el binario corre en cualquier Linux de la misma arquitectura.
target_link_options(chessbot-core PRIVATE -static-libstdc++ -static-libgcc)

enable_testing()
add_subdirectory(tests)
