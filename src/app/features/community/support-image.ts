// Nur dekodierte Pixel übertragen, ohne Dateinamen, Kameradaten oder weitere Frames.
export async function encodeScreenshot(file: File): Promise<string> {
  if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type) || file.size > 5242880)
    throw new Error('Wähle ein PNG-, JPEG- oder WebP-Bild bis 5 MB.');
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw new Error('Das Bild konnte nicht geöffnet werden.');
  try {
    const scale = Math.min(1, 3000 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Das Bild konnte nicht vorbereitet werden.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let encoded = canvas.toDataURL('image/webp', 0.88);
    // Manche Browser erzeugen ein erweitertes WebP mit Farbprofil. Der Upload
    // akzeptiert nur ein einzelnes Bild ohne zusätzliche WebP-Blöcke.
    if (
      !encoded.startsWith('data:image/webp;') ||
      atob(encoded.slice(encoded.indexOf(',') + 1, encoded.indexOf(',') + 25)).slice(12, 16) ===
        'VP8X'
    )
      encoded = canvas.toDataURL('image/jpeg', 0.9);
    if (!/^data:image\/(webp|jpeg);base64,/.test(encoded))
      throw new Error('Dein Browser kann das Bild nicht umwandeln.');
    if (encoded.length > 6990532)
      throw new Error('Das Bild ist zu groß. Wähle einen kleineren Ausschnitt.');
    return encoded.slice(encoded.indexOf(',') + 1);
  } finally {
    image.close();
  }
}
