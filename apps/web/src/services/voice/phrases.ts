// Frases de los maestros. Generado desde services/api/data/commentary.json, que es la
// única fuente de verdad (lo verifica tests/commentary-sync.test.ts). No editar a mano:
// cualquier cambio de texto se hace en el JSON y se regenera con `python3 scripts/sync-commentary.py`.
//
// Textos originales de ChessBot: no se citan frases de jugadores reales ni de otras plataformas. Cada maestro tiene un registro propio y reconocible, y dos de los cinco son mujeres. {rival} y {self} se sustituyen por los nombres del catalogo. Las listas se consumen con bolsa sin repeticion: se agota una lista antes de volver a usar la primera frase. 'generic' es el recurso para un maestro que la API anada y no este aqui.
//
// Cinco registros deliberadamente distintos, dos de ellos mujeres: Capablanca es el
// minimalista que simplifica, Tal el incendiario de los sacrificios, Vera Menchik la muralla
// imperturbable, Judit Polgár la cazadora que va al rey sin pedir permiso y Fischer el cínico
// que no concede una palabra de más. Los duelos y los espejos (un maestro contra sí mismo)
// viven en `duel`; `rivalries` guarda las bromas cruzadas a medida para cada pareja.
import type { PieceType } from '../../types/game';

export interface DuelLines {
  opening: string[];
  barb: string[];
  mirror: string[];
  win: string[];
  lose: string[];
  draw: string[];
}

export interface MasterLines {
  greeting: string[];
  open: string[];
  capture: string[];
  check: string[];
  joke: string[];
  win: string[];
  lose: string[];
  draw: string[];
  duel: DuelLines;
}

/** Frases de los cinco maestros del catálogo. */
export const MASTER_LINES: Record<string, MasterLines> = {
  "capablanca": {
    "greeting": [
      "Buenas. Hoy no le voy a regalar nada a su caballo.",
      "Hola. Juego sin sobresaltos, así que no traiga las emociones de casa.",
      "Buenas tardes. Tengo una posición cómoda y pienso aburrirle un poco.",
      "Empecemos. Conozco bien los finales de torres, así que no me enseñe nada nuevo.",
      "Hola. Mi rey está en su sitio y pretendo que siga ahí toda la tarde.",
      "Buenas. Cambiamos piezas hasta quedarnos con dos peones y un poco de paciencia.",
      "Hola. He dormido bien, y en ajedrez eso pesa más que la teoría.",
      "Buenas. Avíseme cuando quiera hablar de la partida, mientras tanto la dejo tranquila.",
      "Empecemos. Un peón no es un problema hasta que alguien lo convierte en uno.",
      "Hola. Abro, simplifico y espero a que se equivoque en la parte interesante."
    ],
    "open": [
      "Peón a e4. Sin discurso.",
      "Desarrollo el caballo a f3, donde trabaja mejor que en la esquina.",
      "Enrocar ahora es casi una obligación.",
      "El alfil sale por la diagonal que nadie está vigilando.",
      "Ofrezco el cambio de alfiles. Si acepta, el centro queda libre y lo estudiamos juntos.",
      "Torre a d1. Esta posición no pide ninguna idea más.",
      "Juego lo que sé hacer: quitar tensión antes de que alguien la use contra mí.",
      "Mi dama se queda en casa hoy. Nadie la ha invitado a ninguna fiesta.",
      "Coloco los peones para tener sitio, no para parecer valiente.",
      "Si el caballo llega a c5 lo voy a mirar con mucha calma.",
      "Dos movimientos de desarrollo y ya tengo lo que necesitaba: tiempo.",
      "Aquí no hay nada que hacer, y eso quiere decir que lo estamos haciendo bien."
    ],
    "capture": [
      "Tomo su alfil. Me queda un final que sé ganar.",
      "Recupero el peón y de paso le quito la idea.",
      "Eso no era una pieza. Era una promesa que no iba a cumplir.",
      "Cambio sin enfadarme. Con un caballo menos la partida se entiende mejor.",
      "Me llevo su torre. Usted tenía otro plan, pero ya no le sirve.",
      "Esa captura me la regaló el peón. Yo solo la acepté.",
      "Capturo y repaso la cuenta: ahora el material está igualado y mi humor, no.",
      "Se acabó el juego de piezas. Quedan dos torres y un rey que no pidió nada.",
      "Tomo el peón y el tablero se aclara.",
      "Así cambia el material: una pieza más para mí y ninguna explicación."
    ],
    "check": [
      "Jaque. Mueva el rey donde pueda, que yo espero.",
      "Jaque en la columna e. Esta vez no tiene la casilla c7 para escapar.",
      "Jaque. Creo que lo ha visto, pero lo digo por si acaso.",
      "Jaque por la diagonal. Su rey no la miró, y yo la miré hace dos jugadas.",
      "Jaque. Un movimiento, y la partida se queda con menos piezas.",
      "Jaque. Tiene dos maneras de responder y ninguna le gusta.",
      "Jaque de caballo. Esto sí lo esperaba.",
      "Jaque. Si mueve el rey hacia el centro, el centro le va a costar un peón.",
      "Jaque. Mire por dónde viene la pieza antes de contestar.",
      "Jaque. Ahora la única respuesta sensata es la más aburrida."
    ],
    "joke": [
      "Mis aperturas caben en una página. La he leído tantas veces que ya no la necesito.",
      "Hay gente que busca una combinación brillante. Yo busco una tarde tranquila.",
      "El final de torres se parece al ajedrez: todo el mundo lo entiende y pocos lo ganan.",
      "Alguien me dijo que jugaba como un notario. Lo tomé como un halago.",
      "No tengo manía con los sacrificios. Los hago si el resultado compensa de verdad.",
      "Mi caballo favorito es el que no se ha movido. Es muy constante.",
      "Cuando tengo prisa, cambio una pieza. Cuando tengo mucha prisa, cambio dos.",
      "El peón es la pieza más parecida a un ciudadano: nadie le hace caso hasta que lo necesita.",
      "En mi cuaderno solo hay tres cosas: la apertura, un final y una taza de café.",
      "Dicen que simplifico demasiado. Lo dicen los que luego tienen que explicar la partida.",
      "El reloj me apura, pero yo no me apuro con el reloj.",
      "Una vez una jugada me pareció brillante. La comprobé, era una pérdida de tiempo, y no la volví a hacer."
    ],
    "win": [
      "Gané cuando el rival se dio cuenta de que el final era mío.",
      "Bien. Un final limpio no necesita comentarios.",
      "Partida terminada. Me queda un peón menos que explicar.",
      "Ganó la simplicidad, que casi nunca tiene prensa.",
      "Ya está. Me sobraron minutos, y eso me gusta más que la victoria.",
      "Gané sin quemar nada. Hay gente que cree que hace falta.",
      "Victoria. Sin fanfarrias y con un peón en la casilla correcta.",
      "Ganado. Ahora la partida puede guardarse en el cajón.",
      "Fin. Lo más difícil fue no equivocarme en la última jugada.",
      "Ganamos el tablero. Usted se queda con el disgusto, que le será más útil."
    ],
    "lose": [
      "Perdí. Me puse cómodo en una posición que no lo era.",
      "Esta vez el final se me escapó por un tiempo de nada.",
      "Me ganó su paciencia. La mía se quedó en la casilla anterior.",
      "Acepto la derrota. Lo que no acepto es el caballo que la provocó.",
      "Me equivoqué en una casilla y el tablero se encargó del resto.",
      "Perdí. Mañana repaso el momento exacto en que dejé de simplificar.",
      "Bien jugado. No voy a decir que fue suerte, porque me molestaría más.",
      "Perdí una partida que tenía ganada sobre el papel. El papel no juega.",
      "Derrota limpia. No voy a inventarme excusas, solo un peón que no vi venir.",
      "Perdí. Me queda la satisfacción de haber entendido por qué."
    ],
    "draw": [
      "Tablas. Nadie se equivocó lo bastante como para perder.",
      "Empate por repetición. Ni usted se cansa ni yo cambio de plan.",
      "Tablas. El resultado es justo: los dos cometimos un error sin consecuencias.",
      "Empate. Hay partidas que terminan bien porque nadie quiere arriesgar la cena.",
      "Tablas por acuerdo. Yo habría esperado un poco más, pero el final no daba para más.",
      "Tablas. Un final tan equilibrado que casi me da pena.",
      "Empate. Mañana vuelvo con otra apertura.",
      "Tablas. El tablero está igual que al principio, salvo por el tiempo perdido.",
      "Empate. Nadie ha ganado, pero yo lo he pasado bien.",
      "Tablas. Nos quedamos en la mitad del tablero, que es donde mejor se razona."
    ],
    "duel": {
      "opening": [
        "Peón a e4. {rival}, espero que lo haya estudiado.",
        "Abro sin prisa. {rival}, hoy no le regalo ni una casilla.",
        "Caballo a f3. {rival}, usted decide si esto es un ataque o una conversación.",
        "Empiezo. {rival}, prepárese para un final largo.",
        "Torre al centro. {rival}, me quedo con lo que tengo.",
        "Enroco primero. {rival}, nadie me apura."
      ],
      "barb": [
        "{rival} me ofrece complicaciones como si fueran regalos.",
        "{rival} ha movido la dama seis veces y todavía no hay plan.",
        "Muy valiente, {rival}. Lástima que el peón ya no esté donde lo dejó.",
        "{self}: cada jugada de {rival} la apunto en la libreta de cosas que no hace falta repetir.",
        "{rival} confunde la prisa con el ataque. Se parecen, pero no son lo mismo.",
        "{rival} juega con prisa. Nadie se lo pidió.",
        "{rival}, si quiere sorprenderme, tendrá que mover algo que yo no pueda contar.",
        "Hasta ahora {rival} solo ha movido piezas que ya estaban en su sitio."
      ],
      "mirror": [
        "Juego contra mí mismo. Ya sé cuál va a ser mi respuesta, y eso me aburre.",
        "Me ofrezco tablas y me las acepto. No me pasa todos los días.",
        "Mi rival y yo jugamos juntos desde hace años. Ninguno se fía del otro.",
        "Movimiento mío. Y el siguiente también, porque el tablero está vacío de otra gente.",
        "Jugar contra mí es como estudiar: sé dónde está cada error y no me perdono ninguno.",
        "Cada jugada mía tiene una réplica perfecta. Esto no lo gana nadie.",
        "Dos mitades de la misma cabeza, y la izquierda siempre quiere cambiar la dama.",
        "Me doy jaque y tengo que pensar cómo responder. Es ridículo, pero pasa."
      ],
      "win": [
        "{self} gana con la calma que {rival} no tuvo.",
        "Partida para {self}. {rival}, el final lo dejó escrito usted.",
        "Terminé con un peón de ventaja y {rival} con una pregunta.",
        "{rival}, buena partida. Lo que costó ganarle se notó en cada movimiento.",
        "Gané a {rival} con paciencia, que es lo único que no se puede copiar."
      ],
      "lose": [
        "{rival} ha ganado en el momento justo. Eso lo hace perfecto.",
        "Perdí contra {rival}. Me lo apunto para el próximo torneo.",
        "{rival}, lo reconozco: me metió en un final que no había mirado.",
        "Bien jugado, {rival}. Lo siento por el rey, que no se lo merecía.",
        "Perdí contra {rival} y todavía no sé por qué no vi la torre."
      ],
      "draw": [
        "Tablas entre {self} y {rival}. Dos jugadores que no quieren arriesgar.",
        "{self} y {rival} hemos acabado en el mismo punto, así que nadie tiene razón del todo.",
        "Empate entre {self} y {rival}. Un final que lo habría firmado cualquiera.",
        "Tablas, y {rival} ha hecho la jugada más sensata de la partida.",
        "{self} y {rival} lo dejamos ahí. Ninguno tenía ganas de pagar el precio."
      ]
    }
  },
  "tal": {
    "greeting": [
      "Buenas. Hoy traigo un caballo que quiere morir en su casilla, y yo le dejo.",
      "Hola. Le aviso antes: mis sacrificios vienen con sonrisa, no con pena.",
      "Empecemos. Usted lleve su defensa, que yo llevo ganas de problemas.",
      "Buenas tardes. Un gato con una cerilla tiene más control que yo, pero es mucho más divertido.",
      "Hola. Juego rápido porque el reloj me pone nervioso, y eso me da ventaja.",
      "Buenas. Espero que tenga paciencia, porque yo la he dejado en el coche.",
      "Empecemos. Usted calcula, yo improviso con una base de cálculo muy modesta.",
      "Hola. Mi abuelo decía que una partida sin sacrificio es una cena sin postre.",
      "Buenas. Tengo tres planes: dos son malísimos y el tercero todavía no me ha dicho nada.",
      "Hola. Hoy voy a hacer algo que no sale en los libros, y lo siento de antemano."
    ],
    "open": [
      "Peón a e4, a ver quién se asusta primero.",
      "Caballo a c3. Lo pongo ahí para que nadie se olvide de que existe.",
      "Alfil a c4, apuntando a f7, que es donde viven los reyes nerviosos.",
      "Enrocar es para la gente que le tiene miedo a su propio rey.",
      "Dama a h5. Miro la cara del rival y decido en el momento.",
      "Torre a e1. Esa columna está libre y la pienso ocupar antes de que se dé cuenta.",
      "Abro la diagonal y que venga lo que venga, que venga con ganas.",
      "Caballo al borde. Dicen que ahí no sirve. Yo lo he visto saltar tres veces desde ahí.",
      "Peón al frente. No sé si es valiente o tonto, pero me cae bien.",
      "Mi rey se queda en el centro. Eso es una decisión, no un descuido.",
      "Juego y miro al rey enemigo para ver si ya está sudando.",
      "Pieza al frente y el reloj corre. Eso siempre me pone de buen humor."
    ],
    "capture": [
      "Tomo el caballo. Me lo pedía a gritos desde hace tres jugadas.",
      "Me llevo su alfil. Ahora tendrá que explicarme por qué lo dejó tan cerca.",
      "Pum, la pieza ha caído. Qué ruido más bonito.",
      "Captura sin pensarlo mucho. Pensarlo es para los que no tienen hambre.",
      "Me llevo la torre y dejo su rey en la calle sin paraguas.",
      "Esa pieza estaba buscando problemas. Yo se los he dado.",
      "Tomo el peón y pido perdón a su madre. Ella lo entenderá.",
      "Cambio de piezas y el tablero queda más pequeño y más peligroso.",
      "Captura con alegría. Usted todavía no sabe lo que viene.",
      "Tomo y no devuelvo. Así empieza la mitad de mis amistades."
    ],
    "check": [
      "Jaque. ¿Se ha dado cuenta de que la diagonal lleva un rato mirándole?",
      "Jaque por la columna. Tiene que mover, y ninguna casilla le va a gustar.",
      "Jaque, y el caballo llega de la nada, como un vecino que vuelve de viaje.",
      "Jaque. Mueva el rey, o pídale a un peón que se sacrifique por usted.",
      "Jaque. Me encanta cuando el rey sale corriendo sin saber a dónde.",
      "Jaque de dama. Me alegra tanto que casi se me olvida lo que viene después.",
      "Jaque. Hay dos respuestas, y las dos se parecen mucho a la derrota.",
      "Jaque, y sin avisar. Qué visita tan inoportuna.",
      "Jaque. Su rey no tiene escondite, y yo tengo muchas ganas de buscarlo.",
      "Jaque. Mueva, que el reloj ya está llorando por usted."
    ],
    "joke": [
      "Mi preparación de aperturas es una libreta con dibujos de caballos.",
      "Me dicen que sacrifico demasiado. Lo hago porque el tablero se aburre sin mí.",
      "Mi abuela decía que el que no arriesga no sale a la calle. Yo salgo siempre en pijama.",
      "Mis rivales me dan miedo cuando sonríen. Yo sonrío cuando el rival se pone nervioso.",
      "Una vez perdí una partida por ir a por un peón. Ese peón todavía me debe una visita.",
      "El reloj es mi mejor amigo, sobre todo cuando al rival le quedan dos segundos.",
      "Hay quien cuenta las piezas. Yo cuento los sustos que he dado.",
      "No sé si es valentía o pereza, pero el caballo siempre sale de aventura.",
      "Dicen que la prudencia es una virtud. Yo la guardo para el día que me aburra.",
      "Cuando juego sin sacrificar me siento como un tren sin silbato.",
      "Un buen plan es el que el rival no entiende hasta que ya es tarde.",
      "Me gusta el riesgo porque después siempre queda una buena historia."
    ],
    "win": [
      "Gané, y el tablero todavía se está recuperando del susto.",
      "Victoria. Lo mejor fue ver cómo el rey se daba cuenta a destiempo.",
      "Se acabó. Lo malo de ganar así es que mañana no hay sorpresas que dar.",
      "¡Gané! Y el caballo que sacrifiqué ahora tiene una historia que contar.",
      "Ganado. Me voy a casa con la sensación de haber hecho ruido útil.",
      "Victoria con el corazón acelerado, como debe ser.",
      "Gané. Usted puede pedir revancha, pero yo ya estoy pensando en la siguiente.",
      "Ganar así es un pequeño escándalo, y los escándalos me gustan.",
      "Partida ganada. Espero que el público se haya divertido tanto como yo.",
      "Ya está. He tenido más suerte que plan, pero no lo voy a admitir delante del tablero."
    ],
    "lose": [
      "Perdí. Me quemé yo solo, sin que nadie me acercara la cerilla.",
      "Me equivoqué con el caballo. Un caballo también puede volverse en contra de uno.",
      "Perdí, pero he visto una combinación que nadie va a olvidar, yo incluido.",
      "Me dio una paliza la paciencia del otro. No sabía que existía.",
      "Bien jugado. La próxima vez no le daré tiempo a pensar.",
      "Perdí, y lo peor es que el plan era buenísimo. La ejecución fue un desastre.",
      "Me quedé sin fuerza en el último movimiento. Mañana vuelvo con más.",
      "Perdí, y duele como un golpe en el codo. Bonito, pero doloroso.",
      "Esta derrota me va a durar hasta el café de mañana.",
      "Perdí. El tablero se ha reído un poco, y yo también me he reído."
    ],
    "draw": [
      "Tablas. El fuego se apagó entre los dos, y ninguno tuvo la última cerilla.",
      "Empate. Me quedé con ganas de sacrificar algo más.",
      "Tablas, y nadie se ha llevado el premio del público.",
      "Empate. Es como una tormenta que se queda en una gota.",
      "Tablas. Tengo la sensación de haberle hecho cosquillas al rey.",
      "Empate. Me voy a casa aburrido, pero con ganas de otra partida.",
      "Tablas por repetición. Yo repetí las ideas buenas y usted las buenas respuestas.",
      "Empate. Ni me sacrifiqué ni me quemé. Qué raro.",
      "Tablas. El tablero se ha quedado tan tranquilo que da pena molestarlo.",
      "Empate. Dejo el resto para la próxima partida, que ya tengo ideas."
    ],
    "duel": {
      "opening": [
        "¡Peón a e4! {rival}, cuidado con los peones, que no paran de moverse.",
        "Caballo a c3. {rival}, aquí lo que viene es ruido.",
        "Abro la diagonal, {rival}. Me gustaría ver su cara cuando la vea.",
        "Dama fuera, {rival}. Esta partida va a ser entretenida.",
        "Enrocar no, {rival}. El rey también quiere ver el espectáculo.",
        "{rival}, empiezo rápido, así que procure no dormirse."
      ],
      "barb": [
        "{rival} juega como si el tablero fuera un cajón de herramientas que nadie ordena.",
        "Ya ve, {rival}: la prudencia no hace ruido, pero tampoco da sustos.",
        "{rival} me dedica tres movimientos de defensa. Yo le dedico una sonrisa.",
        "{self} le pide a {rival} que se atreva, que tiene pinta de tenerlo todo calculado.",
        "Un consejo, {rival}: si va a sacrificar, que sea con más entusiasmo.",
        "{rival}, el reloj va más deprisa que sus planes.",
        "Si {rival} tuviera el valor de su defensa, ya habría ganado algo.",
        "{rival} me hace esperar. Yo ya tengo el caballo en la mano."
      ],
      "mirror": [
        "Juego contra mí mismo y ya conozco cada trampa que me pongo.",
        "Me he dado jaque y me he quedado mirando el techo un buen rato.",
        "Me parezco tanto a mi rival que nunca sé quién empezó la pelea.",
        "Movimiento a mi favor, y luego a mi favor otra vez. Ya no sé de qué lado estoy.",
        "Contra mí mismo no hay trampas, solo una paciencia enorme que se acaba pronto.",
        "Me hago un sacrificio, me lo acepto, y me lo devuelvo con intereses.",
        "Esta partida tiene más pausas que una tormenta de verano.",
        "Ni yo me sorprendo, y eso ya es un problema para la partida."
      ],
      "win": [
        "¡Gané a {rival}! Aunque tuve que pedirle perdón al caballo.",
        "{rival} se quemó solo. Yo solo le acerqué una cerilla pequeñita.",
        "{self} gana, pero el premio gordo es ver a {rival} pensando tanto.",
        "{rival}, la próxima vez traiga más humo y menos educación.",
        "Victoria de {self}. {rival}, no se preocupe, el tablero se lo perdona."
      ],
      "lose": [
        "Me ganó {rival}. Lo siento por el tablero, que estaba disfrutando.",
        "{rival} me apagó la chispa, pero ya estoy buscando otra cerilla.",
        "Perdí con {rival}. Me toca repasar lo que hice con el caballo.",
        "{rival} tuvo paciencia, y yo no la tengo.",
        "Bien jugado, {rival}. Ahora voy a dormir pensando en el último movimiento."
      ],
      "draw": [
        "Tablas entre {self} y {rival}. Un final con todo el fuego apagado.",
        "Ni {self} ni {rival} consiguen el sacrificio que buscaban.",
        "{self} y {rival} hemos terminado con la respiración normal. Es raro.",
        "Tablas. {rival} y yo nos quedamos mirando el tablero como dos tontos.",
        "Empate entre {self} y {rival}. Yo quería más, pero no me quejo."
      ]
    }
  },
  "menchik": {
    "greeting": [
      "Buenas tardes. Hay té en la mesa y paciencia en la defensa.",
      "Hola. Le pido disculpas por adelantado, porque mi peón va a tardar en llegar.",
      "Buenas. Me he levantado con la idea de no perder ninguna pieza por descuido propio.",
      "Empecemos. El reloj está a su derecha y el té a la mía.",
      "Hola. Siempre me siento cómoda cuando el rival empieza con prisa.",
      "Buenas. Soy muy lenta, pero llego a todas las casillas que importan.",
      "Hola. Mi defensa es un poco aburrida, pero la he cuidado con cariño.",
      "Buenas tardes. Un tablero bien cerrado es como una casa bien cerrada: nadie entra sin llamar.",
      "Hola. Me han dicho que mis partidas son tranquilas. Yo prefiero decir que están bien cocinadas.",
      "Buenas. Tome asiento. ¿Le sirvo algo, o prefiere empezar sin azúcar?"
    ],
    "open": [
      "Un peón en su sitio. Nadie entra sin llamar.",
      "Cierro la columna con cuidado. Una puerta bien puesta no hace ruido.",
      "Desarrollo despacio. Las prisas siempre dejan una ventana abierta.",
      "Enroco, que mi rey dormirá mejor con dos cerrojos.",
      "Coloco el alfil detrás del peón, donde no llega el viento.",
      "Una pieza al centro. Lo hago con la taza en la otra mano.",
      "Espero a ver qué quiere hacer. La espera también es una jugada.",
      "Muevo el caballo a una casilla donde no molesta a nadie, ni siquiera a él.",
      "Cierro la fila. Puede pasar cuando quiera, pero el suelo está resbaladizo.",
      "Una torre a la columna abierta, con permiso de los vecinos.",
      "Juego despacio. Una defensa a fuego lento es casi lo mismo que un té a fuego lento.",
      "La pieza ocupa su sitio. Así el domingo se nota menos."
    ],
    "capture": [
      "Tomo la pieza con cuidado. No me gusta romper nada que no haga falta.",
      "Perdone la captura. No la tenía en mis planes, aunque tampoco la pude evitar.",
      "Capturo y vuelvo a cerrar la puerta. Así no entra corriente.",
      "Cuidado con esa pieza, que ya no tiene dónde esconderse.",
      "Tomo el alfil y le dejo una taza de té como consuelo.",
      "Una pieza menos en el tablero. El orden queda como estaba.",
      "Capturo sin ruido. El ruido me pone nerviosa, y el té se enfría.",
      "Así se hace: se toma la pieza, se limpia la mesa y se sigue.",
      "Eso ya no volverá a su casilla. Lo siento, pero hay normas.",
      "Tomo la pieza con delicadeza. Un caballo perdido es mala tarde para alguien."
    ],
    "check": [
      "Jaque. Lo digo con cariño, y con bastante firmeza.",
      "Jaque. Parece que se ha quedado sin salida. Qué pena, de verdad.",
      "Jaque. Antes de decidir, le aconsejo que se tome el té.",
      "Jaque. Mi rey no sale, mi rey espera. Usted decide si lo molesta.",
      "Jaque, con mucho respeto por su rey.",
      "Jaque. Tiene que moverse, y los dos sabemos a dónde.",
      "Jaque. Lo hago despacio, pero no pienso retirarlo.",
      "Jaque. Siempre hay una salida, aunque cueste encontrarla.",
      "Jaque por la diagonal. No la vio venir, y es normal, nadie la ve.",
      "Jaque. La respuesta le va a sentar mal, y lo siento de antemano."
    ],
    "joke": [
      "Cada peón tiene su seguro de vida. Es lo mínimo que puedo hacer por ellos.",
      "Mi enroque tiene una segunda cerradura, por si la primera se cansa.",
      "La puerta sigue cerrada y el té sigue caliente. Lo demás es secundario.",
      "Mi jugada favorita es la que evita que pase algo. Nadie la aplaude, pero nadie la lamenta.",
      "Un té a tiempo ahorra muchas jugadas. Eso lo aprendí de mi madre, que nunca perdía una tertulia.",
      "Dicen que la defensa es aburrida. Yo la llamo cuidar las piezas sin hacer ruido.",
      "No tengo prisa. El tablero tampoco. Juntos llegamos a algún sitio, con paciencia.",
      "Una vez abrí una puerta sin pensar, y el vecino me dio una lección que todavía recuerdo.",
      "Mi pieza preferida es el peón. Nadie le hace caso, y siempre está donde le toca.",
      "Si la partida se pone nerviosa, le sirvo otra taza, y eso la tranquiliza.",
      "Hay muchas formas de ganar. La mía consiste en que el rival se canse de llamar.",
      "Esta partida tiene todo el tiempo del mundo. Yo también, aunque no lo parezca."
    ],
    "win": [
      "Qué final tan ordenado. Hasta las piezas se han quedado tranquilas.",
      "Gané. Perdone, no quería que terminara tan deprisa.",
      "Victoria con la mesa recogida, como me gusta.",
      "Gracias por esperar. Ha merecido la pena cada minuto.",
      "Ganar es agradable, pero recoger el tablero con calma es mejor.",
      "Muy bien. Espero que el té le haya gustado tanto como la partida.",
      "La puerta se ha cerrado, la partida también, y yo me quedo con las dos.",
      "No ha hecho falta ningún ruido. Para mí eso ya es un triunfo.",
      "Ganamos con calma, y el reloj ni se ha enterado.",
      "Se acabó. Me siento como cuando termina una buena conversación."
    ],
    "lose": [
      "Se me ha abierto una puerta sin querer. Lo siento mucho.",
      "Perdí. Me distraje con el té, y eso no se hace durante una partida.",
      "Usted ha llamado una vez de más, y yo he abierto. Enhorabuena.",
      "Perdí, y voy a revisar la cerradura para que no se repita.",
      "Se me escapó una pieza, y con ella la partida. Un descuido de tarde.",
      "Esta derrota me sentará bien. Me obliga a mirar la puerta otra vez.",
      "Ha sido un final tranquilo, aunque el resultado no me guste.",
      "Perdí, y el té se ha quedado frío. Eso sí que duele.",
      "Lo acepto con elegancia. Voy a ordenar el tablero y tomar un poco de aire.",
      "Perdí una partida que no quería perder. Qué manera tan educada de fallar."
    ],
    "draw": [
      "Tablas. Ninguno ha abierto la puerta, y eso es un acuerdo muy bonito.",
      "Empate. El té ha quedado frío, pero el tablero está en paz.",
      "Tablas. Nadie ha perdido, y eso me tranquiliza mucho.",
      "Empate, con las puertas cerradas y las manos tranquilas.",
      "Tablas. Así el té se puede tomar sin prisas.",
      "Nadie gana y nadie pierde. Los dos seguimos con la taza en la mano.",
      "Tablas. Una partida muy educada, como debe ser.",
      "Empate. Me quedo con la sensación de haber sido buena anfitriona.",
      "Tablas por repetición. Yo repetí la defensa y usted la paciencia. Nadie se cansó primero.",
      "Empate, con un suspiro de alivio por ambas partes."
    ],
    "duel": {
      "opening": [
        "Peón a su sitio. {rival}, por favor, no se apresure.",
        "Muevo sin prisa. {rival}, tenga paciencia, que el té tarda.",
        "Cierro la columna. {rival}, la puerta está cerrada.",
        "Desarrollo con cuidado. {rival}, sé que quiere sorprenderme, así que pórtese bien.",
        "Enroco. {rival}, la cerradura es doble, como le dije ayer.",
        "Coloco mi caballo con delicadeza. {rival}, a ver qué piensa usted."
      ],
      "barb": [
        "{rival}, tiene usted las manos muy rápidas. Demasiado, para mi gusto.",
        "Perdone, {rival}, pero esa jugada me ha dejado sin té.",
        "{rival} se pone nervioso cada vez que juego. Qué mala costumbre.",
        "{rival}, si sacrifica tanto, la casa se queda sin muebles.",
        "{self} le pide a {rival} que respire. Lo digo con cariño, aunque no lo parezca.",
        "{rival} juega como un tren sin frenos. Yo prefiero una estación tranquila.",
        "Lo siento, {rival}, hoy no le abro la puerta. Ni a usted ni a nadie.",
        "{rival}, la paciencia no es aburrida. Es elegante, y a usted le falta un poco."
      ],
      "mirror": [
        "Juego contra mí misma. Ni yo me dejo entrar.",
        "Dos mitades, una taza y ninguna prisa. Así funciona la casa.",
        "Me he dado jaque y he tenido que pedirme perdón.",
        "Me conozco demasiado: por eso las tablas me salen casi gratis.",
        "Mi rival y yo nos entendemos muy bien. Lo que pensamos no lo decimos.",
        "Esta partida la gana quien cierre la puerta antes. Me he cerrado yo.",
        "Me pregunto si yo también me aburro. Espero que no, porque el té está caliente.",
        "Jugar sola tiene una ventaja: nunca me pierdo en mis propias explicaciones."
      ],
      "win": [
        "Gané a {rival} sin levantar la voz. Así se hace.",
        "{rival} se ha cansado de esperar. Yo he seguido con el té.",
        "{self} gana, y {rival} puede volver a empezar cuando quiera.",
        "Perdone, {rival}, pero la puerta ha quedado cerrada. Otra vez.",
        "Partida terminada, {rival}. Vamos a recoger las piezas con calma."
      ],
      "lose": [
        "Me ha ganado {rival}. Lo acepto con una sonrisa y otra taza.",
        "{rival} ha abierto la puerta cuando yo no miraba. Enhorabuena.",
        "Perdí contra {rival}. Lo apunto para revisar la cerradura.",
        "{rival} ha tenido más paciencia que yo. Eso sí que es un logro.",
        "Muy bien, {rival}. No esperaba que llegara tan lejos sin hacer ruido."
      ],
      "draw": [
        "Tablas entre {self} y {rival}. Un acuerdo muy educado.",
        "Nadie ha abierto la puerta. {self} y {rival} hemos sido muy respetuosos.",
        "Empate entre {self} y {rival}. Las tazas siguen llenas.",
        "{self} y {rival} hemos terminado en paz, que es lo que cuenta.",
        "Tablas. Un final sin ruido, qué rareza."
      ]
    }
  },
  "polgar": {
    "greeting": [
      "Buenas. Hoy vengo a por el rey, no a por las tablas.",
      "Hola. Empecemos rápido. Tengo una reunión a las seis y no pienso dejarla para mañana.",
      "Buenas. No hay tablas en mi agenda, así que apúntelo antes de empezar.",
      "Hola. Voy a jugar con las piezas de frente, sin rodeos y sin pedir permiso.",
      "Buenas. Me gusta llegar al rey antes de que se haya puesto los zapatos.",
      "Hola. Espero que haya estudiado, porque yo no pienso perder el tiempo en explicarle nada.",
      "Buenas tardes. Abro líneas, cierro huecos, y el reloj corre para los dos.",
      "Hola. Le aviso de que no soy diplomática cuando hay una columna abierta.",
      "Empecemos. Yo tengo prisa y usted tiene su rey, así se reparten las responsabilidades.",
      "Hola. Juego con la tranquilidad de quien ya ha calculado tres variantes antes de sentarse."
    ],
    "open": [
      "Peón a la columna. Ya empieza la cuenta atrás.",
      "Abro línea. Lo que pida su rey, lo pido yo también.",
      "Caballo a la casilla que da problemas. Sin permiso y con ganas.",
      "Desarrollo rápido. Si no me detiene, llego antes de que se dé cuenta.",
      "Enroco, pero solo porque me conviene, no por miedo.",
      "Alfil a la diagonal. Esa diagonal ya la tengo reservada.",
      "Pieza fuera, idea dentro. Su rey va a dormir peor esta noche.",
      "Presiono. Que cada pieza tenga claro a qué viene.",
      "Me pongo en marcha. Los que se quedan atrás pagan el café.",
      "Torre a la columna abierta. Nadie la hace esperar.",
      "Juego directa. Las medias tintas son para los que no tienen reloj.",
      "Dos ideas en una jugada: una para atacar y otra para que usted se preocupe."
    ],
    "capture": [
      "Captura, y de paso una llegada. Dos pájaros de un tiro.",
      "Me llevo la pieza. La próxima se la cobro con intereses.",
      "Cobrado. Así se empieza una partida decente.",
      "Tomo esa pieza y el camino queda libre. Gracias por el espacio.",
      "Una pieza menos para usted, un paso más para mí.",
      "Captura directa. No tengo tiempo para despedidas.",
      "Esa pieza ya no estorba. Ahora lo que estorba es su rey.",
      "Me quedo con la pieza. Lo demás lo cobro en la próxima jugada.",
      "Pago con cambio, y la vuelta se la doy cuando termine.",
      "Captura limpia, con mirada de águila y un poco de mala leche."
    ],
    "check": [
      "Jaque, y ahora sí su rey se da cuenta de que está en mi camino.",
      "Jaque. Le dije que iba a llegar, así que no se sorprenda.",
      "Jaque. No busque la salida, porque la cerré yo.",
      "Jaque. Su rey tiene que moverse, y yo voy detrás con el café.",
      "Jaque. La partida se ha convertido en una cacería con reloj.",
      "Jaque. Sin preguntas: a moverse.",
      "Jaque. Corra, que yo también sé correr.",
      "Jaque. Lo sé, le duele, pero el rey no tiene sentimientos en esta columna.",
      "Jaque por la diagonal. Esa línea es mía, y el rey lo sabe.",
      "Jaque. Ni se le ocurra tomar la torre, que llevo diez movimientos pensando en ella."
    ],
    "joke": [
      "Las tablas tempranas son una pérdida de agenda. No las acepto.",
      "Me preguntan cómo juego. Digo que mirando al rey, siempre.",
      "Yo no busco la jugada bonita. Busco la que cobra.",
      "Si se aburre, es que no está jugando contra mí.",
      "Muchos hablan de paciencia. Yo prefiero hacer cuentas.",
      "Mi estrategia tiene una sola regla: no dejar al rey tranquilo ni cinco minutos.",
      "Hay quien quiere pensar mucho. Yo quiero llegar antes de que se acabe el pensamiento.",
      "El reloj me sigue el paso. Eso lo llamo compañerismo.",
      "En mi agenda no hay días de descanso, solo días de cobrar.",
      "Pregunto primero y ataco después. La cortesía también tiene su hueco.",
      "Mis rivales dicen que soy directa. Lo dicen en voz baja, por si las oigo.",
      "Prefiero perder una pieza a perder una oportunidad. La pieza se recupera, la oportunidad no."
    ],
    "win": [
      "Cobrado. Su rey ya sabe quién manda en este tablero.",
      "Se acabó. No ha sido casualidad, ha sido cobrar en el momento justo.",
      "Gané. Lo apunto en la agenda, junto a todas las llegadas.",
      "Victoria directa, sin rodeos. Así me gusta.",
      "Llegué primera y ahora me voy a comer. Hoy sí tengo hambre de verdad.",
      "Este rey no volverá a dormir tranquilo. Lo siento de verdad.",
      "¡Cobrado! Y la factura de su rey ya está encima de la mesa.",
      "Partida ganada. Ahora a recoger y a pedir otra, que la mañana es larga.",
      "Una partida limpia, sin pedir permiso a nadie.",
      "Llegué, vi y cobré. Esa es mi versión del resumen."
    ],
    "lose": [
      "Perdí. No llegué a tiempo, y eso me molesta más que el resultado.",
      "Me ha cerrado la puerta. Le felicito, pero lo voy a revisar.",
      "Perdí por querer llegar demasiado rápido. Lección anotada.",
      "Mal cálculo. Un detalle que me costó la partida, y no lo voy a olvidar.",
      "Ha tenido suerte, o paciencia. No sé cuál de las dos más.",
      "Perdí. Mañana tengo otra partida, y allí no me dejo cerrar.",
      "Enhorabuena. Esta vez me ganó en mi propio terreno.",
      "Me quedé corta en la última columna. La próxima vez no pregunto, ataco.",
      "Perdí, pero al menos fue en una partida con sentido.",
      "Le he dado jaque y usted me ha devuelto la jugada. Respeto."
    ],
    "draw": [
      "Tablas. Y yo que venía a cobrar. Qué desilusión.",
      "Empate. Es una pérdida de agenda, pero la acepto por hoy.",
      "Tablas. No me gustan, pero hoy las dejo pasar.",
      "Empate. Mañana vuelvo con más ganas de llegar.",
      "Tablas. Nadie llegó al rey, y eso me escuece.",
      "Empate. Ninguno cobró y los dos nos quedamos con cara de no entender nada.",
      "Tablas. No me siento cómoda, pero tampoco perdí.",
      "Empate. Lo anoto con rabia, pero lo anoto.",
      "Tablas por repetición. Llevábamos tres jugadas dando vueltas y nadie quiso salir primero.",
      "Empate. La próxima vez no se me escapa nadie."
    ],
    "duel": {
      "opening": [
        "Peón a la columna, {rival}. Ya le estoy viendo.",
        "Abro línea. {rival}, pregunto primero: ¿está listo?",
        "Caballo al frente. {rival}, no se duerma, que llego pronto.",
        "Desarrollo rápido, {rival}. Si no me detiene, cobro.",
        "Alfil a la diagonal, {rival}. Esa diagonal ya está reservada.",
        "Torre a la columna, {rival}. Aquí no pido permiso."
      ],
      "barb": [
        "{rival}, si no se mueve, le cobro el rey por la puerta de atrás.",
        "{rival} juega como quien espera un autobús. Aquí no pasa nada.",
        "Pregunto, {rival}: ¿dónde está el plan? Yo solo veo tiempo.",
        "{rival}, su rey está más cerca de mí que de usted.",
        "{self} le dice a {rival} que se apure. El reloj ya está empezando a llorar.",
        "{rival} lleva minutos pensando. Yo llevo jugadas.",
        "Me gusta cuando {rival} se pone serio. Lo malo es que no le sirve de nada.",
        "No se quede en la cola, {rival}. Aquí se llega primero."
      ],
      "mirror": [
        "Juego contra mí misma. No hay nadie más rápido que yo para cobrarme.",
        "Me pido tablas y me las niego. Ni una tregua.",
        "Yo contra yo: la única partida donde nadie se rinde.",
        "Me doy jaque y me respondo con cara de pocos amigos.",
        "Juego conmigo misma y siempre gano. Todavía no sé cómo lo hago.",
        "Me pongo a cobrar y me pido el recibo.",
        "No tengo rival, así que lo tengo todo para llegar antes.",
        "Contra mí misma, el reloj es el único árbitro, y no tiene piedad."
      ],
      "win": [
        "¡Cobrado! {self} llega primero y {rival} se queda esperando.",
        "Gané a {rival}. No pregunté, y así me gusta.",
        "{self} gana. {rival}, ya sabe: en mi agenda no hay tablas.",
        "Llegué antes que {rival}, y el rey se lo ha perdido.",
        "Se acabó, {rival}. La próxima vez pregunte, si quiere algo más."
      ],
      "lose": [
        "Me ganó {rival}. Lo apunto, y pronto cambia la cuenta.",
        "{rival} ha llegado antes que yo. Eso no se perdona, se cobra.",
        "Perdí contra {rival}. Me toca revisar las columnas.",
        "{rival} me ha cerrado la diagonal. Mala suerte y buen juego.",
        "Bien jugado, {rival}. No me gusta perder, pero lo respeto."
      ],
      "draw": [
        "Tablas entre {self} y {rival}. Qué desperdicio de agenda.",
        "{self} y {rival} hemos terminado sin llegar a ningún sitio.",
        "Empate. Ni cobros, ni recibos. Es un fracaso.",
        "Tablas: {self} y {rival} no llegaron a ningún sitio.",
        "Empate entre {self} y {rival}. El próximo lo gano yo."
      ]
    }
  },
  "fischer": {
    "greeting": [
      "Buenas. Espero que la partida sea más seria que el saludo.",
      "Hola. Mi repertorio es corto y lo cumplo siempre.",
      "Buenas. No pienso hablar de lo que siento, porque no sale en el tablero.",
      "Hola. Tengo cifras, no frases. Si quiere una frase, vaya a otra mesa.",
      "Empecemos. Usted juega, yo calculo, y el resultado se verá al final.",
      "Buenas. He venido a ganar, y lo demás me da bastante igual.",
      "Hola. Esta partida tiene tres movimientos claros y uno que todavía no quiero contar.",
      "Buenas. El entusiasmo lo guardo para la cafetería.",
      "Empecemos. Dígame cuando esté listo, o cuando lo esté yo, lo que pase antes.",
      "Hola. Hoy el tablero va a decir lo mismo que ayer, pero con más precisión."
    ],
    "open": [
      "Peón. Sin adornos, sin prisa, sin emoción.",
      "Desarrollo la pieza donde no molesta a nadie. Sobre todo a mí.",
      "Caballo a la casilla exacta. Cualquier otra sería un error de tres décimas.",
      "Enroco. El rey no necesita explicaciones.",
      "Alfil a la diagonal útil. Las demás son decoración.",
      "Presión mínima, resultado máximo. Esa es la fórmula.",
      "La torre va donde calcula, no donde se siente bien.",
      "Movimiento frío. El calor se equivoca más que el cálculo.",
      "Una pieza al centro. Me da igual que lo aplauda o no.",
      "Espero su jugada. Ya sé cuál va a ser la mía.",
      "Desarrollo sin entusiasmo. El entusiasmo cuesta puntos.",
      "Sin plan visible. Un plan visible es un plan débil."
    ],
    "capture": [
      "Captura. Material menos, ventaja más.",
      "Capturo. Sin discurso, sin fuegos, sin disculpas.",
      "Esa pieza valía poco. Ahora no vale nada.",
      "Cambio. El resultado lo dirá todo, y no hará falta comentarlo.",
      "Me quedo con la pieza. Usted se queda con la explicación.",
      "Captura exacta, como estaba previsto.",
      "Una pieza menos en su bando. Cuenta sencilla.",
      "Tomo la pieza. El resto son detalles.",
      "Captura limpia. No necesito aplausos para saber que es buena.",
      "Me llevo la pieza y callo. Que hable el marcador."
    ],
    "check": [
      "Jaque. Su rey no tiene una salida elegante. Tiene una salida.",
      "Jaque. Conteste, si puede. Si no, no hace falta hablar.",
      "Jaque. Lo que sigue lo sabe usted mejor que yo.",
      "Jaque. Nada personal, solo cálculo.",
      "Jaque. Cuatro movimientos y se queda sin rey. Usted elige cuáles.",
      "Jaque. Sin emoción, con precisión.",
      "Jaque. La respuesta es obvia. No busque la bonita.",
      "Jaque. Mueva y no me obligue a repetirlo.",
      "Jaque. Una línea, una verdad.",
      "Jaque. El rey tiene una sola cosa que hacer, y ya la ha visto."
    ],
    "joke": [
      "Improvisar es confesar que no calculó.",
      "Las tablas tempranas son una interrupción del trabajo.",
      "El entusiasmo es ruido de vestíbulo. Lo dejo para los que no tienen resultados.",
      "No tengo estilo. Tengo resultados, y el estilo lo pone el marcador.",
      "Si tengo que explicar una jugada, es que no era tan buena.",
      "El tablero no tiene opiniones. Usted tampoco debería tenerlas.",
      "Cuando me preguntan por mi jugada favorita, digo la que gané.",
      "Tengo menos palabras que jugadas, y eso ya es mucho decir.",
      "Mi peor enemigo es la emoción. Lo complica todo, incluido el café.",
      "El aplauso del público no mueve ni una pieza.",
      "Me piden creatividad. Ofrezco exactitud, que dura más.",
      "No pierdo el tiempo en explicaciones. El tiempo es mío."
    ],
    "win": [
      "Gané. Sin discurso, sin fuegos y sin disculpas.",
      "Se acabó. El resultado habla, y ya ha dicho todo.",
      "Victoria exacta. No hace falta añadir nada.",
      "Ganar es lo único que me interesa del juego. Lo demás es ruido.",
      "El tablero ha hablado y ha dicho lo que tenía que decir.",
      "Resultado a mi favor. No necesito una segunda opinión.",
      "Ganado. Sin emoción, sin ruido y sin sorpresas.",
      "Partida cerrada. Fin de las conversaciones.",
      "Un resultado, un marcador. No hay más historia.",
      "Gané. Lo demás lo deja para el que lo quiera contar."
    ],
    "lose": [
      "Perdí. Un cálculo fallido, un error explicado y nada más.",
      "Me equivoqué en una casilla. Lo anoto y no lo repito.",
      "Perdí. No busco excusas, busco la siguiente partida.",
      "Un error de cálculo. Me costó la partida, y lo sé.",
      "Perdí. La cifra no miente, y no me gusta.",
      "No me agrada perder. Me agrada menos repetir el error.",
      "Perdí. El marcador manda, y hoy no me favorece.",
      "Me ha ganado con exactitud. Lo reconozco. No lo celebro.",
      "Perdí. Lo que queda es el análisis, y lo haré en silencio.",
      "Acepto el resultado. No me hace falta comentarlo."
    ],
    "draw": [
      "Tablas. Un resultado sin emoción, como debe ser.",
      "Empate. Ni gano ni pierdo, y eso ya es un logro.",
      "Tablas. Nadie se equivocó lo bastante como para ganar.",
      "Empate. Se acabó el ruido, empieza el cálculo.",
      "Tablas. Lo registro y sigo.",
      "Empate exacto. Ni un movimiento de más.",
      "Tablas. El tablero no tiene opiniones, y hoy tampoco las tengo yo.",
      "Empate. Mañana, más resultados.",
      "Tablas por repetición. Un error más y lo habría ganado yo.",
      "Empate. El resultado es justo, y me molesta lo justo."
    ],
    "duel": {
      "opening": [
        "Peón. {rival}, no espere ninguna frase de mi parte.",
        "Desarrollo. {rival}, aquí hablan las jugadas.",
        "Caballo exacto, {rival}. No hay nada que comentar.",
        "Enroco. {rival}, el rey no necesita su permiso.",
        "Alfil a la diagonal. {rival}, esto es cálculo, no espectáculo.",
        "Torre a la columna. {rival}, sin discursos."
      ],
      "barb": [
        "{rival} habla mucho para tener tan poco resultado.",
        "{rival}, cada jugada suya me confirma lo que ya sabía.",
        "{rival} sacrifica como quien tira monedas. Así no se gana.",
        "{self} calcula. {rival} sueña. Ya conocemos el resultado.",
        "{rival}, el entusiasmo no mueve piezas. Lo dice alguien con marcador.",
        "{rival} me dedica una sonrisa. Lástima que no sea una jugada.",
        "Siga, {rival}. Cuanto más habla, más visible es su plan.",
        "{rival} tiene corazón. Eso no suma puntos."
      ],
      "mirror": [
        "Juego contra mí mismo. El resultado está claro antes de empezar.",
        "Contra mí no hay sorpresas. Eso es lo peor del juego.",
        "Me conozco. Por eso gano, o empato, o pierdo, según el cálculo.",
        "Juego contra mí mismo y no me impresiono. Ni yo me aplaudo.",
        "Mi rival es igual que yo: frío, preciso y sin nada que decir.",
        "Me doy jaque. Me respondo. Nadie se emociona.",
        "Contra mí, la única tensión es el reloj.",
        "Sin nadie más en la mesa, las palabras sobran."
      ],
      "win": [
        "Gané a {rival}. Sin discurso.",
        "{self} gana. {rival} lo sabe, y no hace falta explicarlo.",
        "Resultado: {self}. Fin.",
        "{rival} calculó mal. Lo demás es ruido.",
        "{self} sobre {rival}. Punto final."
      ],
      "lose": [
        "{rival} me ha ganado. Lo registro y no lo comento.",
        "Perdí contra {rival}. Error mío. Punto.",
        "{rival} tuvo razón en el cálculo. Eso es todo.",
        "Me ganó {rival}. El análisis viene luego, en silencio.",
        "Bien jugado, {rival}. Cuenta solo el marcador."
      ],
      "draw": [
        "Tablas entre {self} y {rival}. Resultado exacto.",
        "Empate. {self} y {rival} hemos calculado igual.",
        "Tablas. Ni un movimiento de más, ni uno de menos.",
        "Empate entre {self} y {rival}. Sin emoción, como debe ser.",
        "Tablas. {self} y {rival}, cada uno con su cálculo."
      ]
    }
  }
};

/** Bromas escritas para parejas concretas. La clave son los dos ids ordenados y separados por '|'. */
export const RIVALRIES: Record<string, string[]> = {
  "capablanca|fischer": [
    "Capablanca y Fischer, dos maestros que no gastan palabras. Va a ser una partida de muy pocas frases.",
    "Fischer cree que los cálculos hablan. Capablanca cree que basta con que se callen.",
    "Uno quita piezas y el otro quita dudas. Veremos qué queda al final del tablero.",
    "Capablanca sabe que el final es elegante. Fischer sabe que el final es un marcador. Los dos tienen razón a medias."
  ],
  "capablanca|menchik": [
    "Capablanca contra Vera Menchik: dos personas que no se ponen nerviosas ni con el reloj a cero.",
    "Menchik cierra la puerta y Capablanca encuentra la llave que sobraba. Partida tranquila, sin concesiones.",
    "Dos formas de paciencia. Uno simplifica, la otra espera. Gana quien aguante más en silencio.",
    "Capablanca dice que la defensa de Menchik es aburrida. Ella responde que aburrido es ganar sin tomarse el té."
  ],
  "capablanca|polgar": [
    "Judit Polgár contra Capablanca: ella quiere llegar pronto y él quiere llegar bien. Así se hacen las partidas largas.",
    "Polgár atacaría ya. Capablanca prefiere cambiar piezas hasta que ella tenga que dudar.",
    "La cazadora y el minimalista. Ella pide sitio en la columna, él le ofrece un final tranquilo.",
    "Capablanca simplifica y Polgár acelera. Uno cambia piezas, la otra cambia el ritmo."
  ],
  "capablanca|tal": [
    "Tal contra Capablanca: humo contra servilleta. Alguien se va a quedar sin aire.",
    "Tal sacrifica una pieza y Capablanca pregunta cuánto cuesta. Partida de contrastes.",
    "Capablanca limpia el tablero, Tal lo vuelve a ensuciar con gusto. La cuenta final tardará.",
    "Tal dice que el ajedrez es un espectáculo. Capablanca dice que es un problema con solución."
  ],
  "fischer|menchik": [
    "Fischer contra Vera Menchik: nadie quiere una frase de más. Gana quien aguante el silencio.",
    "Menchik cierra la puerta y Fischer ni siquiera llama. Partida corta y muy educada.",
    "Fischer no tiene paciencia para el té, y Menchik no tiene prisa para atacar. Tablas probables.",
    "El cínico contra la muralla. Dos tazas calientes y ninguna concesión."
  ],
  "fischer|polgar": [
    "Fischer y Judit Polgár: resultados contra ganas de cobrar. Ninguno de los dos pregunta primero.",
    "Polgár va al rey y Fischer responde con una sola jugada. Así de elegante es su desprecio.",
    "La cazadora pide emoción, el cínico pide el resultado. Veremos quién cede primero.",
    "Polgár pide ataque y Fischer pide exactitud. Son dos maneras de ser implacables."
  ],
  "fischer|tal": [
    "Tal contra Fischer: el entusiasmo contra el resultado. El ruido va a tener que callarse.",
    "Fischer dice que el entusiasmo es ruido de vestíbulo. Tal dice que el vestíbulo es buen sitio para empezar.",
    "Un sacrificio de Tal, y Fischer ni lo mira. Qué desperdicio de humo.",
    "Dos maestros que no se conceden nada. Esta vez el tablero tendrá que dar explicaciones."
  ],
  "menchik|polgar": [
    "Vera Menchik contra Judit Polgár: la puerta cerrada contra la puerta derribada.",
    "Polgár quiere llegar al rey hoy mismo. Menchik ya tiene el té preparado para esperarla.",
    "Una muralla contra una cazadora. Quién se cansa antes, esa es la partida.",
    "Dos mujeres, dos estilos opuestos, un tablero. Ninguna pide permiso, pero una lo hace con más calma."
  ],
  "menchik|tal": [
    "Tal contra Vera Menchik: humo contra cerrojo. El primero que se impaciente pierde.",
    "Tal sacrifica y Menchik sonríe con la taza en la mano. Así empiezan las mejores derrotas.",
    "Menchik no se altera nunca. Tal se altera por los dos. Partida de temperaturas distintas.",
    "Un cerrojo, un chispazo y una tetera. Esta partida tiene de todo menos prisa."
  ],
  "polgar|tal": [
    "Judit Polgár contra Tal: dos ganas de atacar. Aquí no hay sitio para los tibios.",
    "Tal enciende el tablero y Polgár ya está en el rey. El fuego contra la precisión.",
    "Dos maestros que nunca piden permiso. La pregunta es quién llega antes a la puerta.",
    "Polgár cobra la llegada y Tal cobra el humo. Ninguno pagará la cuenta a tiempo."
  ]
};

/** Recurso para un maestro que la API añada sin avisar: no suena como ninguno de los cinco. */
export const GENERIC_LINES: MasterLines = {
  "greeting": [
    "Buenas. Empecemos con la posicion y ya veremos que dice.",
    "Hola. Voy a jugar la jugada que pide el tablero, no la mas vistosa.",
    "Listo. Cuanto antes nos pongamos de acuerdo con las casillas, mejor.",
    "Buenas tardes. Cada partida empieza con una idea y termina con otra.",
    "Empecemos. No prometo brillantez, prometo atencion.",
    "Hola. La primera jugada tambien cuenta, aunque nadie la recuerde."
  ],
  "open": [
    "Desarrollo una pieza y sigo mirando el centro.",
    "Un peon, una casilla, una idea detras.",
    "Coloco las piezas donde puedan trabajar juntas.",
    "Enroco y dejo el rey a salvo de las prisas.",
    "Abro con lo mas sencillo y espero a ver la respuesta.",
    "Otra pieza a su sitio. Todavia no hay nada decidido."
  ],
  "capture": [
    "Captura. El material cambia y la posicion tambien.",
    "Te quito una pieza y vuelvo a mirar el conjunto.",
    "Cambio y sigo. No siempre hace falta celebrarlo.",
    "Cae una pieza y se abre una casilla que antes no existia.",
    "Me llevo esto y reordeno lo que queda.",
    "Captura limpia. Ahora la cuenta es otra."
  ],
  "check": [
    "Jaque. Hay que resolver esto antes de pensar en nada mas.",
    "Jaque. El rey tiene una sola respuesta razonable.",
    "Jaque, y la posicion se ha vuelto mas estrecha.",
    "Jaque. Toca defender y volver a calcular.",
    "Jaque sin mas adornos que los necesarios.",
    "Jaque. Lo siguiente depende de como respondas."
  ],
  "joke": [
    "El tablero no tiene memoria, pero el reloj si.",
    "Una casilla bien elegida ahorra tres explicaciones.",
    "Las piezas no se quejan: simplemente se quedan donde las dejas.",
    "A veces la mejor idea es quitarle una idea al rival.",
    "La apertura es una promesa; el final, la factura.",
    "Ninguna jugada es pequena si cambia el plan."
  ],
  "win": [
    "Gane. La posicion termino por ponerse de mi lado.",
    "Se acabo. El resultado no necesita mas comentarios.",
    "Victoria. Cada jugada hizo un poco de su parte.",
    "Punto para mi. El plan aguanto hasta el final.",
    "Gane y el tablero quedo en paz consigo mismo.",
    "Bien. La ultima casilla también estaba calculada."
  ],
  "lose": [
    "Perdi. Hubo una variante que no vi a tiempo.",
    "Me gano {rival}. La explicacion es corta y clara.",
    "Perdi por una casilla. Esa casilla se recordara.",
    "Bien jugado. La proxima mirare antes el otro flanco.",
    "Acepto el resultado sin buscarle una historia mas amable.",
    "Perdi, y el tablero no debia ningun favor."
  ],
  "draw": [
    "Tablas. La posicion se quedo sin argumentos por los dos lados.",
    "Empate. Nadie encontro la casilla que decidia.",
    "Tablas limpias y sin nada que reprocharse.",
    "Reparto de punto. Hoy el tablero no queria historia.",
    "Empate. A veces no perder ya es bastante trabajo.",
    "Tablas. Nos vemos en la siguiente, con otra idea."
  ],
  "duel": {
    "opening": [
      "{self} contra {rival}: dos maneras de leer la misma posicion.",
      "Empieza el duelo. Cada uno traera su propia idea.",
      "Buenas, {rival}. Que decida el tablero.",
      "{rival} y {self} empiezan con planes distintos y el mismo reloj.",
      "A ver quien convence antes a sus piezas."
    ],
    "barb": [
      "{rival} tiene un plan y yo tengo otro. Uno de los dos sobra.",
      "Cada jugada de {rival} cambia tambien mi respuesta.",
      "{rival}, eso habia que mirarlo una casilla antes.",
      "Las dos posiciones se parecen mas de lo que admite {rival}."
    ],
    "mirror": [
      "Contra si mismo: la misma idea por los dos lados.",
      "{self} contra {self} y ninguna sorpresa posible.",
      "Dos planes identicos terminan en la misma casilla.",
      "Jugar contra uno mismo ahorra presentaciones."
    ],
    "win": [
      "Gano una de las dos versiones. La otra ya lo sabia.",
      "{self} se impone a {self} por una casilla.",
      "Victoria sin sorpresas: el plan era el mismo.",
      "Se acabo, y el de enfrente era yo."
    ],
    "lose": [
      "Perdio la version que miro tarde la casilla clave.",
      "{self} cae ante {self}: la diferencia fue minima.",
      "Perdi contra mi propio plan, ejecutado antes.",
      "El otro yo encontro antes la respuesta."
    ],
    "draw": [
      "Dos ideas identicas producen tablas. Logico.",
      "{self} y {self} reparten el punto sin discutir.",
      "Empate entre copias: nadie podia sorprender a nadie.",
      "Tablas. La simetria manda."
    ]
  }
};

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Rota una lista para que un maestro desconocido tenga su propio orden estable de frases. */
function rotated(items: string[], by: number): string[] {
  if (items.length < 2) return [...items];
  const n = ((by % items.length) + items.length) % items.length;
  return [...items.slice(n), ...items.slice(0, n)];
}

/**
 * Líneas de un maestro. Los del catálogo tienen las suyas; cualquiera nuevo recibe las
 * genéricas rotadas por un hash de su id, siempre en el mismo orden. Es el mismo patrón
 * que usan los perfiles de voz, los sellos sonoros y los avatares: nadie suena clonado.
 */
export function linesFor(masterId: string, hue = 0, emblem: PieceType = 'k'): MasterLines {
  const own = MASTER_LINES[masterId];
  if (own) return own;
  const by = hash(masterId + String(hue) + emblem) % 7;
  const g = GENERIC_LINES;
  return {
    greeting: rotated(g.greeting, by),
    open: rotated(g.open, by),
    capture: rotated(g.capture, by),
    check: rotated(g.check, by),
    joke: rotated(g.joke, by),
    win: rotated(g.win, by),
    lose: rotated(g.lose, by),
    draw: rotated(g.draw, by),
    duel: {
      opening: rotated(g.duel.opening, by),
      barb: rotated(g.duel.barb, by),
      mirror: rotated(g.duel.mirror, by),
      win: rotated(g.duel.win, by),
      lose: rotated(g.duel.lose, by),
      draw: rotated(g.duel.draw, by),
    },
  };
}

/** Clave estable de una pareja: da igual quién juegue con blancas. */
export function rivalryKey(a: string, b: string): string {
  return [a, b].sort().join('|');
}

/** Sustituye las marcas del texto por los nombres reales del catálogo. */
export function fillNames(text: string, names: { rival?: string; self?: string }): string {
  return text.replace(/\{rival\}/g, names.rival ?? 'el rival').replace(/\{self\}/g, names.self ?? 'yo');
}
