import { photoBytes } from './photo-loader.mjs';

// Draws what Compare shows as one JPEG. Drawing keeps only pixels, so camera
// details and other metadata in the saved photos never reach the file.
const margin = 32;
const gap = 24;
const font = (size, weight = 400) => `${weight} ${size}px system-ui, sans-serif`;

// Matches the transform of .compare-viewport img, so a picture repeats the
// screen. Movement is a share of the frame. Tilt and size are about its center.
export async function drawFrame(draw, { x, y, width, height }, { photo, missing, alignment = {} }, zoom, signal) {
  draw.save();
  draw.beginPath();
  draw.rect(x, y, width, height);
  draw.clip();
  draw.fillStyle = '#edf0ea';
  draw.fillRect(x, y, width, height);
  draw.translate(x + width / 2, y + height / 2);
  if (photo) {
    const bitmap = await createImageBitmap(await photoBytes(photo, signal));
    try {
      signal.throwIfAborted();
      const fit = Math.min(width / bitmap.width, height / bitmap.height);
      const size = (alignment.scale ?? 100) / 100;
      draw.translate(zoom.x * width, zoom.y * height);
      draw.scale(zoom.scale, zoom.scale);
      draw.translate((alignment['shift-x'] ?? 0) / 100 * width, (alignment['shift-y'] ?? 0) / 100 * height);
      draw.rotate((alignment.tilt ?? 0) * Math.PI / 180);
      draw.scale(size, size);
      draw.imageSmoothingQuality = 'high';
      draw.drawImage(bitmap, -bitmap.width * fit / 2, -bitmap.height * fit / 2, bitmap.width * fit, bitmap.height * fit);
    } finally {
      bitmap.close();
    }
  } else {
    draw.fillStyle = '#52685e';
    draw.font = font(36);
    draw.textAlign = 'center';
    draw.fillText(missing, 0, 0, width - 2 * margin);
  }
  draw.restore();
}

// A scene is one angle as shown: { title, layout, aspect, split, photos }.
// Each photo is { date, note, photo, missing, alignment }.
export async function comparisonPicture({ title, layout, aspect, split, photos }, zoom, signal) {
  const columns = layout === 'pairs' ? photos.length : 1;
  const rows = layout === 'stacked' ? photos.length : 1;
  const width = columns > 1 ? 1080 : 1440;
  const height = Math.round(width / aspect);
  const captionHeight = photos.some(({ note }) => note) ? 152 : 96;
  const top = margin + (title ? 88 : 0);
  const canvas = document.createElement('canvas');
  canvas.width = 2 * margin + columns * width + (columns - 1) * gap;
  canvas.height = top + rows * (captionHeight + height) + (rows - 1) * gap + margin;
  const draw = canvas.getContext('2d');
  draw.fillStyle = '#ffffff';
  draw.fillRect(0, 0, canvas.width, canvas.height);

  function write(text, x, y, size, weight, limit, align = 'left') {
    draw.fillStyle = '#183c31';
    draw.font = font(size, weight);
    draw.textAlign = align;
    draw.fillText(text, x, y, limit);
  }
  if (title) write(title, margin, margin + 56, 60, 650, canvas.width - 2 * margin);
  function caption({ date, note }, x, y, limit, align) {
    write(date, x, y + 64, 64, 600, limit, align);
    if (note) write(note, x, y + 124, 48, 400, limit, align);
  }

  if (layout === 'split') {
    const [left, right] = photos;
    const frame = { x: margin, y: top + captionHeight, width, height };
    caption(left, margin, top, width / 2 - gap);
    caption(right, margin + width, top, width / 2 - gap, 'right');
    await drawFrame(draw, frame, right, zoom, signal);
    const line = margin + width * split / 100;
    draw.save();
    draw.beginPath();
    draw.rect(margin, frame.y, line - margin, height);
    draw.clip();
    await drawFrame(draw, frame, left, zoom, signal);
    draw.restore();
    draw.fillStyle = '#183c31';
    draw.fillRect(line - 4, frame.y, 8, height);
    draw.fillStyle = '#ffffff';
    draw.fillRect(line - 2, frame.y, 4, height);
  } else {
    for (const [i, photo] of photos.entries()) {
      const x = margin + (columns > 1 ? i * (width + gap) : 0);
      const y = top + (rows > 1 ? i * (captionHeight + height + gap) : 0);
      caption(photo, x, y, width);
      await drawFrame(draw, { x, y: y + captionHeight, width, height }, photo, zoom, signal);
    }
  }
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .92));
  signal.throwIfAborted();
  if (blob?.type !== 'image/jpeg') throw Error('Could not create the picture.');
  return blob;
}
