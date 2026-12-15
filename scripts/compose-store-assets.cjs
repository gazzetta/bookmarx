const fs = require('node:fs');
const path = require('node:path');
const sharp = require('../src/website/node_modules/sharp');
const storeAssets = path.resolve(__dirname, '../store-assets');

// destination defaults to the committed store-assets folder; tests pass their own output folder.
module.exports = async function compose(popupScreenshot, destination = storeAssets) {
  fs.mkdirSync(destination, { recursive: true });
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800">
    <rect width="1280" height="800" fill="#FBF8F3"/>
    <rect x="800" y="0" width="480" height="800" fill="#EDE6D9"/>
    <g fill="#1A1A1A" font-family="Segoe UI,Arial,sans-serif">
      <text x="80" y="130" font-size="32" font-weight="700">BookMarx</text>
      <text x="80" y="270" font-size="58" font-weight="700">Your bookmarks.</text>
      <text x="80" y="345" font-size="58" font-weight="700">Across your browsers.</text>
      <text x="80" y="440" font-size="25">Choose when to upload local changes.</text>
      <text x="80" y="490" font-size="25">Apply updates from your master collection.</text>
      <text x="80" y="540" font-size="25">Keep folders and bookmark locations together.</text>
      <text x="80" y="690" font-size="19">Free plan available. Account and verified email required.</text>
      <text x="80" y="725" font-size="19">Higher limits and extra collections are available on paid plans.</text>
    </g></svg>`);
  const popup = await sharp(popupScreenshot).resize({ width: 360, height: 680, fit: 'inside' }).png().toBuffer();
  const size = await sharp(popup).metadata();
  await sharp(background).composite([{ input: popup, left: 860, top: Math.round((800 - size.height) / 2) }])
    .png().toFile(path.join(destination, 'screenshot-sync-1280x800.png'));
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="440" height="280">
    <rect width="440" height="280" fill="#1A1A1A"/>
    <g fill="#FBF8F3" font-family="Segoe UI,Arial,sans-serif" text-anchor="middle">
      <text x="220" y="167" font-size="38" font-weight="700">BookMarx</text>
      <text x="220" y="212" font-size="20">Bookmarks across your browsers</text>
    </g></svg>`);
  const icon = await sharp(path.resolve(__dirname, '../src/extension/assets/icons/icon.svg')).resize(96).png().toBuffer();
  await sharp(tile).composite([{ input: icon, left: 172, top: 22 }]).png().toFile(path.join(destination, 'promo-440x280.png'));
  fs.copyFileSync(path.resolve(__dirname, '../src/extension/assets/icons/icon-128.png'), path.join(destination, 'icon-128.png'));
};
