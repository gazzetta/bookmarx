// Rasterise the extension's existing bookmark mark; no generated brand artwork.
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('../src/website/node_modules/sharp');

const destination = path.resolve(__dirname, '../src/extension/assets/icons');
const mark = '<rect x="16" y="16" width="96" height="96" rx="24" fill="#FBF8F3"/><path d="M48 36h32a4 4 0 0 1 4 4v52L64 82 44 92V40a4 4 0 0 1 4-4Z" fill="#1A1A1A"/>';
const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">${mark}</svg>`);
async function main() {
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, 'icon.svg'), svg);
  for (const size of [16, 32, 48, 128]) {
    // Toolbar icons use the complete canvas; the store icon retains transparent padding.
    const source = size === 128 ? svg : Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="16 16 96 96">${mark}</svg>`);
    await sharp(source).resize(size, size).png().toFile(path.join(destination, `icon-${size}.png`));
  }
  console.log('Generated 16, 32, 48 and 128 px extension icons.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
