// Fotos de ejemplo (studio/demo/, lista en studio.json > demoPhotos). Están en el propio
// repositorio, así que no se comprueba una a una por la red: se usan las de la lista.
// En el móvil, las versiones ligeras (studio.json > demoPhotos.light: WebP de 1080 px, un tercio
// del peso): son las primeras fotos que se descargan al llegar de un anuncio y frenaban la entrada.
const small = () => matchMedia("(max-width: 700px)").matches;
export function demoPhotoUrls({ folder, files, light } = {}) {
  if (!files?.length) return [];
  const lite = Boolean(light) && small();
  return files.map((f) => new URL(folder + (lite ? light + f.replace(/\.jpe?g$/i, ".webp") : f), location.href).href);
}

// Las parejas de ejemplo (demoPhotos.couples: una lista de fotos por pareja, la primera es la
// portada). Sin parejas, una sola con todas las fotos de files.
export function demoCouples({ folder, files, light, couples } = {}) {
  return (couples || []).map((list) => demoPhotoUrls({ folder, light, files: list })).filter((l) => l.length);
}

// Una foto de ejemplo suelta (las del juego, «demo/foto-06.jpg»): en el móvil, su versión ligera.
export const lightDemoPhoto = (src, light = "ligera/") =>
  small() && /^demo\/foto-\d+\.jpe?g$/i.test(src || "") ? src.replace(/^demo\//, `demo/${light}`).replace(/\.jpe?g$/i, ".webp") : src;

// Pone las fotos de ejemplo en el config de demo de cada plantilla:
// portada, galería (Clásica) y capítulos de la historia (Editorial). La galería lleva al menos
// dos fotos, o tantas como traiga el ejemplo de la plantilla (las fotos en capas de «Del día a la
// noche» necesitan más para lucir).
// focus: encuadre de la portada de esa pareja (studio.json > demoPhotos.focus), si lo tiene.
export function applyDemoPhotos(base, photos, focus) {
  if (!photos.length) return base;
  base.event.photo = photos[0];
  if (focus) base.event.photoFocus = focus; else delete base.event.photoFocus;
  base.gallery = photos.slice(1, 1 + Math.max(2, base.gallery?.length || 0));
  base.story?.chapters?.forEach((c, i) => { if (photos[i + 1]) c.photo = photos[i + 1]; });
  return base;
}

export const pickRandom = (list, n) => [...list].sort(() => Math.random() - 0.5).slice(0, n);
