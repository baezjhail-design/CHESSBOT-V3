cmake_minimum_required(VERSION 3.16)
# Compilar con ESP-IDF:  idf.py -C firmware/sensor-esp32 build   (SIN VALIDAR en placa)
# Reutiliza el códec de tramas y los mensajes del núcleo de la Raspberry Pi: misma fuente, mismo protocolo.
set(CORE ${CMAKE_CURRENT_LIST_DIR}/../../core)
if(ESP_PLATFORM)
  include($ENV{IDF_PATH}/tools/cmake/project.cmake)
  idf_component_register(
    SRCS src/main.cpp ${CORE}/src/link/frame.cpp ${CORE}/src/domain/types.cpp
    INCLUDE_DIRS include ${CORE}/include
    REQUIRES driver esp_adc esp_timer)
  project(sensor-esp32)
else()
  # En el PC solo hay cabeceras portables (scanner.h, thermal.h): se prueban desde core/tests.
  project(sensor-esp32 VERSION 0.1.0 LANGUAGES CXX)
  add_library(sensor_esp32_portable INTERFACE)
  target_include_directories(sensor_esp32_portable INTERFACE include)
endif()
