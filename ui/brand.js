export const logoUrl = new URL('./assets/tandem.svg', import.meta.url).href;
export const logoImage = (size) => `<img width="${size}" height="${size}" alt="" src="${logoUrl}">`;
