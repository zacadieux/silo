// Seasonal themes. The server picks the season, so the web and TV apps always match, and sends the colors along:
// a new theme needs no new TV app. Drawings are in public/themes (.svg for the web, .png for TVs).
import { getSetting } from './db.js';

const c = (bg, bg2, bg3, line, muted, accent, accent2) => ({ bg, bg2, bg3, line, muted, accent, accent2 });
export const THEMES = {
  classic: { label: 'Classic', colors: c('#121316', '#1a1c21', '#23262d', '#2e323a', '#9a9ca3', '#f2a93b', '#ffd28a') },
  winter: { label: 'Winter', colors: c('#10141b', '#171d27', '#202938', '#2c3748', '#98a2b1', '#8cc4f0', '#c6e2fa') },
  spring: { label: 'Spring', colors: c('#111613', '#19201b', '#222c25', '#2f3b33', '#98a59c', '#f09ab8', '#ffc9da') },
  summer: { label: 'Summer', colors: c('#0e1618', '#152124', '#1e2e32', '#2a3d42', '#94a5a9', '#ffd04a', '#ffe596') },
  autumn: { label: 'Autumn', colors: c('#17120f', '#211a15', '#2d241d', '#3d3128', '#a89c91', '#ee8a43', '#ffbd90') },
  halloween: { label: 'Halloween', colors: c('#14101a', '#1d1726', '#292035', '#392d49', '#a297b0', '#ff8f2a', '#ffbe7a') },
  christmas: { label: 'Christmas', colors: c('#0f1613', '#16211b', '#1f2e26', '#2b3e34', '#96a69d', '#f0c75e', '#ffe3a0') },
};
export const THEME_CHOICES = ['auto', ...Object.keys(THEMES)];

/** The household's part: which half of the world it is in, and whether holidays get their own look. */
export const themeSettings = () => ({ south: getSetting('theme_south') === '1', holidays: getSetting('theme_holidays', '1') !== '0' });

/** Seasons by whole months (winter is December to February in the north), in the server's time zone. */
export function seasonOf(date = new Date(), { south = false, holidays = true } = {}) {
  const month = date.getMonth(); // 0 is January
  const day = date.getDate();
  if (holidays && month === 9 && day >= 15) return 'halloween';
  if (holidays && month === 11 && day <= 26) return 'christmas';
  const quarter = Math.floor(((month + 1) % 12) / 3);
  return ['winter', 'spring', 'summer', 'autumn'][(quarter + (south ? 2 : 0)) % 4];
}

/** What an app shows for a profile's choice ('auto' follows the seasons). */
export function themeFor(choice = 'auto', date = new Date()) {
  const season = seasonOf(date, themeSettings());
  const name = THEMES[choice] ? choice : season;
  return {
    name, ...THEMES[name], art: name !== 'classic', choice: THEMES[choice] ? choice : 'auto',
    choices: THEME_CHOICES.map((id) => ({ id, label: id === 'auto' ? `Follow the seasons (now ${THEMES[season].label})` : THEMES[id].label, bg: THEMES[id]?.colors.bg })),
  };
}
