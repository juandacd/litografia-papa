// =============================================
// CONFIGURACIÓN DEL SERVIDOR
// =============================================
// La clave de acceso NUNCA va aquí: la escribe el usuario en la app.

// Hoja "Litografia PRUEBA": solo se usa al abrir la app en este computador.
const URL_API_PRUEBA = 'https://script.google.com/macros/s/AKfycbx8rQHLBWzwRsbiT3g3ZC1h4JdfjtgQ8Rwi-CsuQZWAQYrj6O9MymmAsEnWvOaGBdM0/exec';

// Hoja "Litografia" (cuenta del negocio). La usa el sitio publicado. Si se
// deja vacía, muestra "App sin configurar" y nunca usa la de prueba.
const URL_API_PRODUCCION = 'https://script.google.com/macros/s/AKfycbw-LYk3fSfIF6emrbYod1Xw9Pvy9Kn2_YWNXfxvou_YSTrGC82Pd3VOdpeKeAf4JYnyBQ/exec';

const ES_PRUEBA = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const URL_API = ES_PRUEBA ? URL_API_PRUEBA : URL_API_PRODUCCION;
