#pragma once
// PINES — PLANTILLA SIN VALIDAR. Rellenar con la ficha de pines del equipo (carpeta del Drive) antes de compilar para la placa.
// Aquí solo se declaran; ningún valor es definitivo.
namespace pins {
constexpr int UART_TX = 17;        // hacia RX de la Pi
constexpr int UART_RX = 16;        // desde TX de la Pi
constexpr int MUX_S0 = 25, MUX_S1 = 26, MUX_S2 = 27, MUX_S3 = 14;  // direccionamiento común de los conmutadores 16:1
constexpr int MUX_EN[7] = {32, 33, 4, 5, 18, 19, 21};              // habilita un conmutador (6 son 96 antenas; el 7.º es repuesto)
constexpr int READER_DEMOD = 34;   // salida demodulada del chip lector 125 kHz
constexpr int READER_CLK = 35;
constexpr int NTC[3] = {36, 39, 13};   // 3 termistores (ADC)
constexpr int FAN_PWM = 22;        // módulo MOSFET de ventiladores
constexpr int ESTOP_IN = 23;       // botón de parada de emergencia (entrada con pull-up, activo en bajo)
}  // namespace pins
