// Programa de profesionales: un código por profesional (finca, planner, fotógrafo…). La pareja llega
// con ?ref=CODIGO o lo escribe al reservar. Lo que hace cada código está en la base de datos
// (tabla partners y migración 20261216000200_profesionales.sql).
export const validRef = (v) => typeof v === "string" && /^[A-Za-z0-9 -]{3,24}$/.test(v.trim());
