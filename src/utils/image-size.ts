export interface ImageSize {
  width: number;
  height: number;
}

const pngSize = (buffer: Buffer): ImageSize | null =>
  buffer.length >= 24 ? { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) } : null;

// segmen JPEG dibaca berurutan sampai bertemu SOF (awal gambar), yang menyimpan ukurannya
const jpegSize = (buffer: Buffer): ImageSize | null => {
  let offset = 2;
  while (offset + 9 < buffer.length && buffer[offset] === 0xff) {
    const marker = buffer[offset + 1]!;
    // C4, C8, dan CC berada di rentang yang sama tetapi bukan SOF
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
    offset += 2 + buffer.readUInt16BE(offset + 2);
  }
  return null;
};

/** Ukuran gambar PNG atau JPEG dari isi filenya; null untuk format lain atau file rusak */
const imageSize = (buffer: Buffer): ImageSize | null => {
  if (buffer.length > 8 && buffer.readUInt32BE(0) === 0x89504e47) return pngSize(buffer);
  if (buffer.length > 4 && buffer.readUInt16BE(0) === 0xffd8) return jpegSize(buffer);
  return null;
};

// selisih rasio yang masih wajar, mis. 1790x2240 untuk 4:5
const RATIO_TOLERANCE = 0.08;

/** Masalah rasio gambar terhadap format ("1080x1350"); null bila sesuai atau ukurannya tidak terbaca */
export const ratioProblem = (image: Buffer, format: string): string | null => {
  const [width, height] = format.split('x').map(Number);
  const size = imageSize(image);
  if (!width || !height || !size?.width || !size.height) return null;
  const difference = Math.abs(size.width / size.height / (width / height) - 1);
  return difference > RATIO_TOLERANCE ? `the image is ${size.width}x${size.height} but the canvas must be ${width}x${height}` : null;
};
