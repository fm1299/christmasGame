// Preguntas del juego. `answer` es el índice (0-3) de la opción correcta.
// Esto vive SOLO en el servidor: nunca se envía `answer` al navegador.
module.exports = [
  {
    clue: 'Vivo aislado en la cima del Monte Crumpit',
    emojis: ['🟢', '😠', '🐕', '🛷', '🎁'],
    options: ['El Lorax', 'Grinch', 'Óscar el Gruñón', 'Krampus'],
    answer: 1,
  },
  {
    clue: 'Viajé desde muy lejos y llevé mirra como ofrenda',
    emojis: ['🤴🏾', '👑', '🐪', '⭐', '🏺'],
    options: ['Rey Baltasar', 'Rey Melchor', 'Rey Gaspar', 'Rey Herodes'],
    answer: 0,
  },
  {
    clue: 'Soy un experto diseñando trampas.',
    emojis: ['👦', '😱', '🏠', '🎄', '🕷️'],
    options: ['Mi pequeño angelito', 'Mi pobre angelito', 'Solo en casa', 'Mi pobre diablillo'],
    answer: 1,
  },
  {
    clue: 'Un tren mágico recoge a niños en pijama durante la Nochebuena.',
    emojis: ['🚂', '🎫', '☕', '❄️', '🔔'],
    options: [
      'Los fantasmas de Scrooge',
      'Charlie y la fábrica de chocolates',
      'El Expreso Polar',
      'Klaus',
    ],
    answer: 2,
  },
  {
    clue: 'Al principio sentía tanta vergüenza de mi apariencia que intenté tapar el centro de mi cara.',
    emojis: ['🦌', '🔴', '💡', '⛏️', '❄️'],
    options: [
      'Rodolfo, el reno',
      'Rudolph, el pequeño reno',
      'Rodolfo y la fábrica de Santa',
      'El reno Rodolfo al rescate',
    ],
    answer: 0,
  },
];
