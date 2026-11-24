// Turns a picture chosen by the admin into a small square logo (JPEG data: URL, about 5-10 KB)
// so it can be stored in the database and sent to every visitor quickly.

const SIZE = 160;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

function loadImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('That file could not be read as a picture. Please choose a PNG or JPEG image.'));
        };
        img.src = url;
    });
}

export async function fileToLogoDataUrl(file) {
    if (!file.type.startsWith('image/')) throw new Error('Please choose an image file (PNG or JPEG).');
    if (file.size > MAX_FILE_BYTES) throw new Error('That picture is too big (max 8 MB). Please choose a smaller one.');
    const img = await loadImage(file);

    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const g = canvas.getContext('2d');
    g.fillStyle = '#ffffff'; // transparent logos get a white background
    g.fillRect(0, 0, SIZE, SIZE);
    // fit the whole picture inside the square (nothing is cut off)
    const scale = Math.min(SIZE / img.width, SIZE / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    g.drawImage(img, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    return canvas.toDataURL('image/jpeg', 0.85);
}
