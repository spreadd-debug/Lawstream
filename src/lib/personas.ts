// Ficha de persona (migración 059): helpers para reconocer a alguien que
// ya contactó al estudio. Mismas reglas que usa la migración en SQL
// (ls_norm_nombre / ls_norm_tel / ls_norm_email), así la app y la base
// coinciden en qué es "el mismo nombre" o "el mismo teléfono".

import type { Client } from '../types';

export const normNombre = (t?: string | null): string =>
  (t ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();

/** Últimos 8 dígitos (ignora +54, 9, 011…). Vacío si hay menos de 6. */
export const normTel = (t?: string | null): string => {
  const d = (t ?? '').replace(/\D/g, '');
  return d.length >= 6 ? d.slice(-8) : '';
};

export const normEmail = (t?: string | null): string => (t ?? '').trim().toLowerCase();

export const normDni = (t?: string | null): string => (t ?? '').replace(/\D/g, '');

export interface PersonaParecida {
  client: Client;
  motivos: string[]; // 'nombre' | 'teléfono' | 'email'
}

/** Fichas que podrían ser la misma persona: mismo nombre, mismo teléfono
 *  o mismo email. Ordena primero las que coinciden en más cosas. */
export const buscarPersonasParecidas = (
  clients: Client[],
  datos: { name?: string; phone?: string; email?: string },
  max = 3,
): PersonaParecida[] => {
  const n = normNombre(datos.name);
  const t = normTel(datos.phone);
  const e = normEmail(datos.email);
  if (n.length < 3 && !t && !e) return [];
  return clients
    .map(c => {
      const motivos: string[] = [];
      if (n.length >= 3 && normNombre(c.name) === n) motivos.push('nombre');
      if (t && normTel(c.phone) === t) motivos.push('teléfono');
      if (e && normEmail(c.email) === e) motivos.push('email');
      return { client: c, motivos };
    })
    .filter(x => x.motivos.length > 0)
    .sort((a, b) => b.motivos.length - a.motivos.length)
    .slice(0, max);
};
