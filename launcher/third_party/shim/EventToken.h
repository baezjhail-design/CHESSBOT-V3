/* Sustituto mínimo de EventToken.h (del SDK de Windows) que mingw-w64 no trae.
   Definición idéntica a la del SDK; solo la necesita WebView2.h. */
#pragma once
#ifndef __EventToken_h__
#define __EventToken_h__
typedef struct EventRegistrationToken {
  __int64 value;
} EventRegistrationToken;
#endif
