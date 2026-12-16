/**
 * Catálogo curado de carreras populares de España y Europa.
 * Calcula automáticamente la próxima fecha futura para cada evento.
 */

export const POPULAR_RACES = [
  { id: 'valencia-10k', name: '10K Valencia Ibercaja', city: 'Valencia', country: 'España', distanceKm: 10, month: 1, day: 11, defaultTarget: '00:52:00', note: 'Circuito totalmente llano y rápido homologado' },
  { id: 'valencia-15k', name: '15K Valencia Abierta al Mar', city: 'Valencia', country: 'España', distanceKm: 15, month: 4, day: 25, defaultTarget: '01:22:30', note: 'Recorrido marítimo llano ideal para negativo' },
  { id: 'valencia-21k', name: 'Medio Maratón Valencia Trinidad Alfonso', city: 'Valencia', country: 'España', distanceKm: 21.1, month: 10, day: 25, defaultTarget: '01:55:00', note: 'Uno de los medios maratones más rápidos del mundo' },
  { id: 'valencia-42k', name: 'Maratón Valencia Trinidad Alfonso', city: 'Valencia', country: 'España', distanceKm: 42.2, month: 12, day: 6, defaultTarget: '03:58:00', note: 'Circuito llano con gran ambiente hasta la Ciutat de les Arts' },
  { id: 'san-silvestre-vallecana', name: 'San Silvestre Vallecana Popular', city: 'Madrid', country: 'España', distanceKm: 10, month: 12, day: 31, defaultTarget: '00:54:00', note: 'Clásica de fin de año con perfil neto favorable y subida final' },
  { id: 'madrid-21k', name: 'Movistar Madrid Medio Maratón', city: 'Madrid', country: 'España', distanceKm: 21.1, month: 3, day: 22, defaultTarget: '01:58:00', note: 'Recorrido urbano exigente con toboganes céntricos' },
  { id: 'madrid-42k', name: 'Zurich Rock n Roll Running Series Madrid', city: 'Madrid', country: 'España', distanceKm: 42.2, month: 4, day: 26, defaultTarget: '04:05:00', note: 'Maratón con desnivel; requiere cuidar ritmo en primera mitad' },
  { id: 'barcelona-21k', name: 'eDreams Mitja Marató Barcelona', city: 'Barcelona', country: 'España', distanceKm: 21.1, month: 2, day: 15, defaultTarget: '01:54:00', note: 'Circuito rápido céntrico a nivel del mar' },
  { id: 'barcelona-42k', name: 'Zurich Marató Barcelona', city: 'Barcelona', country: 'España', distanceKm: 42.2, month: 3, day: 15, defaultTarget: '03:59:00', note: 'Trazado renovado más llano y monumental' },
  { id: 'cursa-bombers', name: 'Cursa dels Bombers Barcelona', city: 'Barcelona', country: 'España', distanceKm: 10, month: 11, day: 8, defaultTarget: '00:52:00', note: '10K urbano muy rápido y popular en Barcelona' },
  { id: 'behobia-ss', name: 'Behobia - San Sebastián', city: 'San Sebastián', country: 'España', distanceKm: 20, month: 11, day: 8, defaultTarget: '01:52:00', note: '20 km míticos con subidas exigentes (Gaintxurizketa y Miracruz)' },
  { id: 'sevilla-21k', name: 'Medio Maratón de Sevilla', city: 'Sevilla', country: 'España', distanceKm: 21.1, month: 1, day: 25, defaultTarget: '01:54:00', note: 'El medio maratón más llano de Europa prácticamente sin desnivel' },
  { id: 'sevilla-42k', name: 'Zurich Maratón de Sevilla', city: 'Sevilla', country: 'España', distanceKm: 42.2, month: 2, day: 22, defaultTarget: '03:56:00', note: 'Circuito rapidísimo al nivel del Guadalquivir' },
  { id: 'malaga-21k', name: 'Media Maratón Ciudad de Málaga', city: 'Málaga', country: 'España', distanceKm: 21.1, month: 3, day: 15, defaultTarget: '01:56:00', note: 'Recorrido costero llano junto al paseo marítimo' },
  { id: 'malaga-42k', name: 'Generali Maratón Málaga', city: 'Málaga', country: 'España', distanceKm: 42.2, month: 12, day: 13, defaultTarget: '03:59:00', note: 'Clima suave invernal y perfil favorable para marca' },
  { id: 'bilbao-21k', name: 'Bilbao Night Marathon (Media)', city: 'Bilbao', country: 'España', distanceKm: 21.1, month: 10, day: 17, defaultTarget: '01:56:00', note: 'Carrera nocturna festiva junto a la ría y Guggenheim' },
  { id: 'alicante-21k', name: 'Media Maratón Internacional de Alicante', city: 'Alicante', country: 'España', distanceKm: 21.1, month: 2, day: 22, defaultTarget: '01:58:00', note: 'Circuito urbano mediterráneo con zona portuaria' },
  { id: 'zaragoza-10k', name: '10K del Roscón Zaragoza', city: 'Zaragoza', country: 'España', distanceKm: 10, month: 1, day: 25, defaultTarget: '00:53:00', note: '10K popular llano en el Parque del Agua' },
  { id: 'carrera-mujer-5k', name: 'Carrera de la Mujer (Circuito Nacional)', city: 'España', country: 'España', distanceKm: 5, month: 5, day: 10, defaultTarget: '00:26:30', note: '5K popular festivo perfecto para debutar o buscar chispa' },
  { id: 'berlin-21k', name: 'GENERALI Berlin Half Marathon', city: 'Berlín', country: 'Alemania', distanceKm: 21.1, month: 3, day: 29, defaultTarget: '01:54:00', note: 'Avenidas anchas y llanas de la capital alemana' },
  { id: 'berlin-42k', name: 'BMW Berlin Marathon', city: 'Berlín', country: 'Alemania', distanceKm: 42.2, month: 9, day: 27, defaultTarget: '03:55:00', note: 'Uno de los World Marathon Majors más rápidos' },
  { id: 'paris-42k', name: 'Schneider Electric Marathon de Paris', city: 'París', country: 'Francia', distanceKm: 42.2, month: 4, day: 12, defaultTarget: '04:00:00', note: 'Salida en Campos Elíseos recorriendo Sena y Bois de Boulogne' },
  { id: 'londres-42k', name: 'TCS London Marathon', city: 'Londres', country: 'Reino Unido', distanceKm: 42.2, month: 4, day: 26, defaultTarget: '03:58:00', note: 'Major británico desde Greenwich hasta The Mall' },
  { id: 'copenhague-21k', name: 'Copenhagen Half Marathon', city: 'Copenhague', country: 'Dinamarca', distanceKm: 21.1, month: 9, day: 13, defaultTarget: '01:54:00', note: 'SuperHalfs ultrarrápido y prácticamente llano' },
  { id: 'lisboa-21k', name: 'EDP Lisbon Half Marathon', city: 'Lisboa', country: 'Portugal', distanceKm: 21.1, month: 3, day: 8, defaultTarget: '01:56:00', note: 'Salida icónica cruzando el Puente 25 de Abril' },
  { id: 'amsterdam-42k', name: 'TCS Amsterdam Marathon', city: 'Ámsterdam', country: 'Países Bajos', distanceKm: 42.2, month: 10, day: 18, defaultTarget: '03:58:00', note: 'Llegada en el Estadio Olímpico sobre terreno muy llano' },
  { id: 'roma-42k', name: 'Acea Run Rome The Marathon', city: 'Roma', country: 'Italia', distanceKm: 42.2, month: 3, day: 22, defaultTarget: '04:05:00', note: 'Paso histórico por Foros Imperiales con tramos de adoquín' },
];

/**
 * Devuelve la próxima fecha futura YYYY-MM-DD para un día/mes dado.
 * @param {number} month 1-12
 * @param {number} day 1-31
 * @param {Date} [refDate]
 * @returns {string}
 */
export function getNextEditionDate(month, day, refDate = new Date()) {
  const baseYear = refDate.getFullYear();
  const todayMid = new Date(baseYear, refDate.getMonth(), refDate.getDate());

  const makeSafeDate = (year) => {
    const lastDay = new Date(year, month, 0).getDate();
    return new Date(year, month - 1, Math.min(day, lastDay));
  };

  let candidate = makeSafeDate(baseYear);
  if (candidate < todayMid) {
    candidate = makeSafeDate(baseYear + 1);
  }

  const y = candidate.getFullYear();
  const m = String(candidate.getMonth() + 1).padStart(2, '0');
  const d = String(candidate.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * Filtra carreras populares por texto libre y categoría de distancia.
 * @param {string} query
 * @param {'all'|'5'|'10'|'15'|'21'|'42'} [distanceFilter]
 */
export function searchRaces(query = '', distanceFilter = 'all') {
  const q = normalizeText(query);

  return POPULAR_RACES.filter((race) => {
    if (distanceFilter !== 'all') {
      const targetBand = Number(distanceFilter);
      if (targetBand === 21) {
        if (race.distanceKm < 19 || race.distanceKm > 22) return false;
      } else if (targetBand === 42) {
        if (race.distanceKm < 40) return false;
      } else if (Math.round(race.distanceKm) !== targetBand) {
        return false;
      }
    }

    if (!q) return true;
    const distTags = `${race.distanceKm}k ${race.distanceKm} km ${race.distanceKm >= 20 && race.distanceKm <= 22 ? 'media maraton half' : ''} ${race.distanceKm >= 40 ? 'maraton marathon' : ''}`;
    const haystack = normalizeText(`${race.name} ${race.city} ${race.country} ${race.note} ${distTags}`);
    return haystack.includes(q);
  }).map((race) => ({
    ...race,
    nextDate: getNextEditionDate(race.month, race.day),
  }));
}
