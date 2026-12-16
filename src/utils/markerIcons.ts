import { CATEGORY_META, type CompetitorCategory } from '../data/storeAnalysis'

/**
 * Generates crisp SVG markup matching the reference image's food category pins:
 * - hotpot: Red circle with hotpot bowl + rising steam
 * - spicy: Red rotated diamond with fiery pot icon
 * - noodle: Blue circle with noodle bowl + chopsticks
 * - bbq: Purple circle with diagonal kebab skewers
 */
export function getCategoryIconSvg(category: CompetitorCategory, size = 34): string {
  const meta = CATEGORY_META[category]

  if (category === 'spicy') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 44 44">
      <defs>
        <linearGradient id="spGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ff5b57"/>
          <stop offset="100%" stop-color="#d61f2c"/>
        </linearGradient>
      </defs>
      <rect x="7" y="7" width="30" height="30" rx="5" transform="rotate(45 22 22)" fill="url(#spGrad)" stroke="#ffffff" stroke-width="2.6"/>
      <path d="M16 23h12l-1.5 5.2a2.2 2.2 0 0 1-2.1 1.6h-4.8a2.2 2.2 0 0 1-2.1-1.6L16 23z" fill="#ffffff"/>
      <path d="M14.5 22.5h15" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
      <path d="M22.2 13.5c1.5 2.1 3.3 3.4 2.4 5.9-.5 1.3-1.8 1.9-2.8 1.9-1.5 0-2.7-1.1-2.7-2.6 0-1.4.9-2.5 1.8-3.6.3 1 .8 1.5 1.3 1.7-.2-1.2-.2-2.2 0-3.3z" fill="#ffe082"/>
    </svg>`
  }

  let innerIcon = ''
  if (category === 'hotpot') {
    innerIcon = `
      <path d="M14.5 22.5h15l-1.3 5.5a2.8 2.8 0 0 1-2.7 2.2h-7a2.8 2.8 0 0 1-2.7-2.2l-1.3-5.5z" fill="#ffffff"/>
      <path d="M12.5 21.8h19" stroke="#ffffff" stroke-width="2.1" stroke-linecap="round"/>
      <path d="M17.5 15.2c-.8 1.2.8 2.1 0 3.3M22 14c-.8 1.2.8 2.2 0 3.5M26.5 15.2c-.8 1.2.8 2.1 0 3.3" stroke="#fff3c4" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      <path d="M17.5 31.8h9" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
    `
  } else if (category === 'noodle') {
    innerIcon = `
      <path d="M13.5 23.2h17c-.5 5-3.8 8-8.5 8s-8-3-8.5-8z" fill="#ffffff"/>
      <path d="M17 31.8h10" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
      <path d="M20.5 22.8l7.5-9.5M24.2 22.8l5.8-7.4" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/>
      <path d="M16.5 19.5c1.5-1.4 3.2-1.4 4.7 0" stroke="#dbeafe" stroke-width="1.8" stroke-linecap="round" fill="none"/>
    `
  } else {
    // bbq skewers
    innerIcon = `
      <g stroke="#ffffff" stroke-width="1.8" stroke-linecap="round">
        <line x1="14" y1="30" x2="25" y2="14"/>
        <line x1="20" y1="31" x2="31" y2="15"/>
      </g>
      <circle cx="18.2" cy="23.8" r="2.3" fill="#ffffff"/>
      <circle cx="21.8" cy="18.6" r="2.3" fill="#fde68a"/>
      <circle cx="24.2" cy="24.8" r="2.3" fill="#ffffff"/>
      <circle cx="27.8" cy="19.6" r="2.3" fill="#fde68a"/>
    `
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 44 44">
    <defs>
      <linearGradient id="bg-${category}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${meta.glowColor}"/>
        <stop offset="100%" stop-color="${meta.color}"/>
      </linearGradient>
    </defs>
    <circle cx="22" cy="22" r="18.5" fill="url(#bg-${category})" stroke="#ffffff" stroke-width="2.6"/>
    ${innerIcon}
  </svg>`
}

/**
 * Generates glossy coral-red to warm-gold 3D target pin SVG harmonized with the red-white brand UI.
 */
export function getTargetPinSvg(width = 58, height = 74): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 64 82">
    <defs>
      <linearGradient id="pinBody" x1="0.16" y1="0.06" x2="0.84" y2="0.96">
        <stop offset="0%" stop-color="#ff8c42"/>
        <stop offset="42%" stop-color="#ff4b3a"/>
        <stop offset="100%" stop-color="#e11d38"/>
      </linearGradient>
      <linearGradient id="pinHighlight" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fff8ec" stop-opacity="0.9"/>
        <stop offset="55%" stop-color="#ffd580" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="#ff4b3a" stop-opacity="0"/>
      </linearGradient>
      <filter id="pinShadow" x="-20%" y="-10%" width="140%" height="135%">
        <feDropShadow dx="0" dy="5" stdDeviation="4" flood-color="#9f1239" flood-opacity="0.42"/>
      </filter>
    </defs>
    <path
      d="M32 4C17.1 4 5 16.1 5 31c0 17.8 21.8 40.3 25.4 44.3a2.2 2.2 0 0 0 3.2 0C37.2 71.3 59 48.8 59 31 59 16.1 46.9 4 32 4z"
      fill="url(#pinBody)"
      stroke="#ffffff"
      stroke-width="2.6"
      filter="url(#pinShadow)"
    />
    <path
      d="M32 8C19.5 8 9.5 18 9.5 30.2c0 8.5 5.4 18.6 11.4 26.8C15.5 46 14 37.5 14 31c0-10.5 8.2-19 18.8-19.5 4.8-.2 9.2 1.2 12.8 3.8C41.8 10.6 37.2 8 32 8z"
      fill="url(#pinHighlight)"
    />
    <circle cx="32" cy="30" r="11.5" fill="#ffffff" stroke="#ffe4d6" stroke-width="2"/>
    <circle cx="32" cy="30" r="6.4" fill="#ff3b30"/>
    <circle cx="29.8" cy="27.8" r="2.2" fill="#fff5f5" opacity="0.9"/>
  </svg>`
}

/**
 * Generates an HTMLImageElement from an SVG string (used to draw Three.js Sprite textures).
 */
export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
