'use strict';

const poolURL = pool => new URL('/beta/public/' + beta.centre + '/' + pool, location.origin).href;

async function hasPublicTimetable(pool) {
  const result = await fetch(poolURL(pool).replace('/beta/public/', '/beta/public-data/'), { cache: 'no-store' });
  return result.ok;
}

function qrArtwork(pool) {
  const code = qrcode(0, 'M');
  const link = poolURL(pool);
  code.addData(link, 'Byte');
  code.make();
  const size = code.getModuleCount();
  const scale = 8;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (size + 8) * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      if (code.isDark(row, column)) ctx.fillRect((column + 4) * scale, (row + 4) * scale, scale, scale);
    }
  }
  return { link, png: canvas.toDataURL('image/png'), svg: code.createSvgTag(6, 24) };
}

function downloadPoolQR(href, format) {
  const link = document.createElement('a');
  link.href = href;
  link.download = 'pool-timetable-qr.' + format;
  link.click();
}

async function printQR(pool) {
  const figure = document.createElement('figure');
  figure.className = 'beta-qr';
  const image = document.createElement('img');
  image.src = qrArtwork(pool).png;
  image.alt = 'QR code for the public pool timetable';
  const caption = document.createElement('figcaption');
  caption.textContent = 'Scan for the latest timetable';
  figure.append(image, caption);
  return figure;
}

async function showPoolQR(pool) {
  const { content, controls } = showBetaDialog('Public timetable QR code');
  const artwork = qrArtwork(pool);
  const code = await printQR(pool);
  content.append(code);
  const address = document.createElement('a');
  address.href = artwork.link;
  address.textContent = artwork.link;
  address.target = '_blank';
  address.rel = 'noopener';
  address.className = 'beta-qr-url';
  content.append(address);
  const status = manageStatus(content);
  manageButton('Copy public URL', controls, status, async () => {
    try {
      await navigator.clipboard.writeText(artwork.link);
      status.textContent = 'Public URL copied.';
    } catch {
      const field = document.createElement('input');
      field.readOnly = true;
      field.value = artwork.link;
      field.setAttribute('aria-label', 'Public URL');
      status.replaceChildren(field);
      field.select();
    }
  });
  controls.append(uiButton('Download PNG', () => downloadPoolQR(artwork.png, 'png')));
  controls.append(uiButton('Download SVG', () => {
    const url = URL.createObjectURL(new Blob([artwork.svg], { type: 'image/svg+xml' }));
    downloadPoolQR(url, 'svg');
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }));
}
