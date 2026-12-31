// Textos de la página de los invitados, en su idioma: castellano, catalán o inglés (para los demás).
// Hablan los novios, de tú a tú y a una sola persona. Los números y las fechas, con Intl.
import { LIMITS, sizeText } from "../../lib/album.js";

const MB = 1024 * 1024;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const n = (one, many) => (x) => `${x} ${x === 1 ? one : many}`;

const es = {
  and: "y",
  title: (names) => `Fotos y vídeos de la boda de ${names}`,
  lead: "Sube aquí las fotos y los vídeos que hagas en nuestra boda.",
  private: "Solo los vemos nosotros dos.",
  name: "Tu nombre", nameHint: "Si quieres, para saber de quién son",
  pick: "Elegir fotos y vídeos", more: "Elegir más", limit: "Vídeos de 1 minuto como mucho. No hay que instalar nada.",
  iphone: "El iPhone puede tardar un poco en prepararlos. Espera sin cerrar la página.",
  later: (d) => `¿Poca cobertura? Puedes subirlos otro día desde casa. Este enlace funciona hasta el ${d}.`,
  looking: "Preparando tus fotos…",
  uploading: (a, b) => `Subiendo ${a} de ${b}`, amount: (a, b) => `${a} de ${b}`,
  keep: "No cierres esta página ni bloquees el móvil hasta que acabe.",
  offline: "Te has quedado sin conexión. En cuanto vuelva, sigue sola.",
  slow: "La conexión va floja. Seguimos intentándolo.",
  busy: "Hay mucha gente subiendo a la vez. En un momento sigue sola.",
  done: "¡Ya las tenemos!", thanks: (name, what, x) => `Gracias${name ? `, ${name}` : ""}. Nos ${x === 1 ? "ha" : "han"} llegado ${what}.`,
  photos: n("foto", "fotos"), videos: n("vídeo", "vídeos"),
  twins: (x) => (x === 1 ? "Una ya la habías elegido." : `${x} ya las habías elegido.`),
  refused: (x) => (x === 1 ? "Este no se ha podido subir" : `Estos ${x} no se han podido subir`),
  failed: (x) => (x === 1 ? "Una se ha quedado a medias." : `${x} se han quedado a medias.`), retry: "Reintentar",
  remove: "Quitar", removeAsk: "¿La quitamos? Dejaremos de verla.", removeYes: "Sí, quitarla", removeNo: "Dejarla",
  removeFail: "No se ha podido quitar: todavía la vemos. Mira si tienes conexión y vuelve a intentarlo.",
  pending: (x) => `La última vez se ${x === 1 ? "quedó 1" : `quedaron ${x}`} sin subir. Elige las mismas y siguen donde iban.`,
  inapp: "Esta ventana puede fallar al subir fotos. Copia el enlace y ábrelo en Safari o en Chrome.", copy: "Copiar el enlace", copied: "Copiado",
  soon: "Aún no está abierto", soonText: (d) => `Podrás subir tus fotos a partir del ${d}. Guarda este enlace.`,
  closed: "Ya no se pueden subir más", closedText: (d) => `El plazo acabó el ${d}. Si te queda alguna, mándanosla directamente.`,
  paused: "Ahora mismo está en pausa", pausedText: "Pregúntanos y lo volvemos a abrir.",
  none: "Este enlace no funciona", noneText: "Vuelve a escanear el código QR. Si sigue igual, avísanos.",
  full: "El álbum está lleno. Avísanos y lo ampliamos.",
  error: "No hemos podido abrir la página", errorText: "Comprueba que tienes internet.", again: "Volver a intentarlo",
  legal: (d) => `Las guarda WeddingWebs en nuestro nombre${d ? ` hasta el ${d}` : ""}. Sube solo lo que hayas hecho tú.`, legalLink: "Privacidad y pedir que se retire una foto",
  state: { mirando: "preparando", espera: "en cola", subiendo: "subiendo", comprobando: "comprobando", lista: "subida", fallo: "a medias" }, photo: "Foto", video: "Vídeo",
  why: {
    tipo: () => "No es una foto ni un vídeo.",
    vacio: () => "Está vacío. Si lo tienes en la nube, ábrelo antes en el móvil para que se descargue.",
    foto_grande: () => `Pesa demasiado: como mucho ${LIMITS.photoBytes / MB} MB.`,
    video_grande: () => `Pesa demasiado: como mucho ${LIMITS.videoBytes / MB} MB.`,
    largo: ({ seconds }) => `Dura ${clock(seconds)} y el máximo es 1 minuto. Recórtalo en tu galería y sube ese trozo.`,
    lleno: () => "El álbum está lleno. Avísanos y lo ampliamos.",
    cerrado: () => "El álbum ya no admite más.",
    demasiadas: () => "Has llegado al máximo de archivos por persona.",
    ilegible: () => "El móvil no nos ha dejado leerlo. Elígelo otra vez.",
    otro: () => "No se ha podido subir.",
  },
};

const ca = {
  and: "i",
  title: (names) => `Fotos i vídeos del casament de ${names}`,
  lead: "Puja aquí les fotos i els vídeos que facis al nostre casament.",
  private: "Només els veiem nosaltres dos.",
  name: "El teu nom", nameHint: "Si vols, per saber de qui són",
  pick: "Triar fotos i vídeos", more: "Triar-ne més", limit: "Vídeos d'1 minut com a màxim. No cal instal·lar res.",
  iphone: "L'iPhone pot trigar una mica a preparar-los. Espera sense tancar la pàgina.",
  later: (d) => `Poca cobertura? Els pots pujar un altre dia des de casa. Aquest enllaç funciona fins al ${d}.`,
  looking: "Preparant les teves fotos…",
  uploading: (a, b) => `Pujant ${a} de ${b}`, amount: (a, b) => `${a} de ${b}`,
  keep: "No tanquis aquesta pàgina ni bloquegis el mòbil fins que acabi.",
  offline: "T'has quedat sense connexió. Quan torni, continua sola.",
  slow: "La connexió va fluixa. Ho seguim intentant.",
  busy: "Hi ha molta gent pujant alhora. En un moment continua sola.",
  done: "Ja les tenim!", thanks: (name, what, x) => `Gràcies${name ? `, ${name}` : ""}. Ens ${x === 1 ? "ha" : "han"} arribat ${what}.`,
  photos: n("foto", "fotos"), videos: n("vídeo", "vídeos"),
  twins: (x) => (x === 1 ? "Una ja l'havies triada." : `${x} ja les havies triades.`),
  refused: (x) => (x === 1 ? "Aquest no s'ha pogut pujar" : `Aquests ${x} no s'han pogut pujar`),
  failed: (x) => (x === 1 ? "Una s'ha quedat a mitges." : `${x} s'han quedat a mitges.`), retry: "Reintentar",
  remove: "Treure", removeAsk: "La traiem? Deixarem de veure-la.", removeYes: "Sí, treure-la", removeNo: "Deixar-la",
  removeFail: "No s'ha pogut treure: encara la veiem. Mira si tens connexió i torna-ho a provar.",
  pending: (x) => `L'última vegada ${x === 1 ? "en va quedar 1" : `en van quedar ${x}`} sense pujar. Tria les mateixes i continuen on anaven.`,
  inapp: "Aquesta finestra pot fallar en pujar fotos. Copia l'enllaç i obre'l al Safari o al Chrome.", copy: "Copiar l'enllaç", copied: "Copiat",
  soon: "Encara no està obert", soonText: (d) => `Podràs pujar les teves fotos a partir del ${d}. Guarda aquest enllaç.`,
  closed: "Ja no se'n poden pujar més", closedText: (d) => `El termini es va acabar el ${d}. Si te'n queda alguna, envia'ns-la directament.`,
  paused: "Ara mateix està en pausa", pausedText: "Pregunta'ns i el tornem a obrir.",
  none: "Aquest enllaç no funciona", noneText: "Torna a escanejar el codi QR. Si continua igual, avisa'ns.",
  full: "L'àlbum està ple. Avisa'ns i l'ampliem.",
  error: "No hem pogut obrir la pàgina", errorText: "Comprova que tens internet.", again: "Tornar-ho a intentar",
  legal: (d) => `Les guarda WeddingWebs en nom nostre${d ? ` fins al ${d}` : ""}. Puja només el que hagis fet tu.`, legalLink: "Privacitat i demanar que es retiri una foto",
  state: { mirando: "preparant", espera: "a la cua", subiendo: "pujant", comprobando: "comprovant", lista: "pujada", fallo: "a mitges" }, photo: "Foto", video: "Vídeo",
  why: {
    tipo: () => "No és una foto ni un vídeo.",
    vacio: () => "Està buit. Si el tens al núvol, obre'l abans al mòbil perquè es descarregui.",
    foto_grande: () => `Pesa massa: com a màxim ${LIMITS.photoBytes / MB} MB.`,
    video_grande: () => `Pesa massa: com a màxim ${LIMITS.videoBytes / MB} MB.`,
    largo: ({ seconds }) => `Dura ${clock(seconds)} i el màxim és 1 minut. Retalla'l a la galeria i puja aquest tros.`,
    lleno: () => "L'àlbum està ple. Avisa'ns i l'ampliem.",
    cerrado: () => "L'àlbum ja no n'admet més.",
    demasiadas: () => "Has arribat al màxim d'arxius per persona.",
    ilegible: () => "El mòbil no ens l'ha deixat llegir. Tria'l una altra vegada.",
    otro: () => "No s'ha pogut pujar.",
  },
};

const en = {
  and: "&",
  title: (names) => `Photos and videos from ${names}'s wedding`,
  lead: "Upload the photos and videos you take at our wedding here.",
  private: "Only the two of us can see them.",
  name: "Your name", nameHint: "Optional, so we know who took them",
  pick: "Choose photos and videos", more: "Choose more", limit: "Videos up to 1 minute. Nothing to install.",
  iphone: "Your iPhone may take a moment to get them ready. Keep this page open.",
  later: (d) => `Bad signal? You can upload them later from home. This link works until ${d}.`,
  looking: "Getting your photos ready…",
  uploading: (a, b) => `Uploading ${a} of ${b}`, amount: (a, b) => `${a} of ${b}`,
  keep: "Don't close this page or lock your phone until it's finished.",
  offline: "You're offline. It will carry on by itself when you're back.",
  slow: "The connection is weak. We're still trying.",
  busy: "Lots of people are uploading right now. It will carry on in a moment.",
  done: "We've got them!", thanks: (name, what) => `Thank you${name ? `, ${name}` : ""}. We've received ${what}.`,
  photos: n("photo", "photos"), videos: n("video", "videos"),
  twins: (x) => (x === 1 ? "You had already chosen one of them." : `You had already chosen ${x} of them.`),
  refused: (x) => (x === 1 ? "This one couldn't be uploaded" : `These ${x} couldn't be uploaded`),
  failed: (x) => (x === 1 ? "One didn't finish." : `${x} didn't finish.`), retry: "Try again",
  remove: "Remove", removeAsk: "Remove it? We won't see it any more.", removeYes: "Yes, remove it", removeNo: "Keep it",
  removeFail: "It could not be removed: we can still see it. Check your connection and try again.",
  pending: (x) => `Last time ${x} ${x === 1 ? "was" : "were"} left to upload. Choose the same ones and they'll carry on where they stopped.`,
  inapp: "Uploading may fail in this window. Copy the link and open it in Safari or Chrome.", copy: "Copy the link", copied: "Copied",
  soon: "Not open yet", soonText: (d) => `You can upload your photos from ${d}. Keep this link.`,
  closed: "Uploads are closed", closedText: (d) => `They closed on ${d}. If you have any left, send them to us directly.`,
  paused: "Paused for now", pausedText: "Ask us and we'll open it again.",
  none: "This link doesn't work", noneText: "Scan the QR code again. If it still doesn't work, let us know.",
  full: "The album is full. Tell us and we'll make more room.",
  error: "We couldn't open the page", errorText: "Check your internet connection.", again: "Try again",
  legal: (d) => `WeddingWebs stores them on our behalf${d ? ` until ${d}` : ""}. Only upload what you took yourself.`, legalLink: "Privacy, and asking for a photo to be removed",
  state: { mirando: "getting ready", espera: "waiting", subiendo: "uploading", comprobando: "checking", lista: "uploaded", fallo: "not finished" }, photo: "Photo", video: "Video",
  why: {
    tipo: () => "It isn't a photo or a video.",
    vacio: () => "It's empty. If it's in the cloud, open it on your phone first so it downloads.",
    foto_grande: () => `It's too big: ${LIMITS.photoBytes / MB} MB at most.`,
    video_grande: () => `It's too big: ${LIMITS.videoBytes / MB} MB at most.`,
    largo: ({ seconds }) => `It's ${clock(seconds)} long and the limit is 1 minute. Trim it in your gallery and upload that part.`,
    lleno: () => "The album is full. Tell us and we'll make more room.",
    cerrado: () => "The album is closed.",
    demasiadas: () => "You've reached the maximum number of files per person.",
    ilegible: () => "Your phone wouldn't let us read it. Choose it again.",
    otro: () => "It couldn't be uploaded.",
  },
};

export const LANGS = { es, ca, en };
export function pickLang(list = []) {
  for (const l of list) {
    const code = String(l).slice(0, 2).toLowerCase();
    if (LANGS[code]) return code;
    if (["gl", "eu", "as"].includes(code)) return "es";
  }
  return list.length ? "en" : "es";
}
export const LOCALE = { es: "es-ES", ca: "ca-ES", en: "en-GB" };
export const dayText = (d, lang) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString(LOCALE[lang], { day: "numeric", month: "long", timeZone: "UTC" });
export const why = (t, code, info) => (t.why[code] || t.why.otro)(info || {});
export { sizeText };
