import sharp, { type Sharp } from 'sharp';

/**
 * Gambar disesuaikan dengan aturan Instagram sebelum disimpan: JPEG, dan di feed rasionya 4:5 sampai 1.91:1. Instagram
 * memotong semua slide mengikuti rasio slide pertama, jadi semua slide ditaruh utuh di kanvas yang sama.
 */
export interface Canvas {
  width: number;
  height: number;
}

const FEED_WIDTH = 1080;
const MIN_FEED_RATIO = 4 / 5;
const MAX_FEED_RATIO = 1.91;
// beda rasio sekecil ini cukup dipotong sedikit di tepi, tanpa latar tambahan
const SAME_RATIO_TOLERANCE = 0.02;

const PADDING_BLUR = 40;

export const STORY_CANVAS: Canvas = { width: 1080, height: 1920 };

/** "1080x1350" (value_param CONTENT_FORMATS) jadi kanvas */
export const canvasOf = (format: string): Canvas => {
  const [width, height] = format.split('x').map(Number);
  return width && height ? { width, height } : { width: FEED_WIDTH, height: FEED_WIDTH };
};

// foto HP menyimpan arah putarnya di EXIF: ukuran yang dipakai adalah ukuran setelah diputar
const ratioOf = async (image: Buffer): Promise<number> => {
  const { autoOrient } = await sharp(image).metadata();
  return autoOrient.width / autoOrient.height;
};

/** Kanvas postingan feed: mengikuti rasio gambar pertama, dibatasi rentang yang diterima Instagram */
export const feedCanvas = async (firstImage: Buffer): Promise<Canvas> => {
  const ratio = Math.min(MAX_FEED_RATIO, Math.max(MIN_FEED_RATIO, await ratioOf(firstImage)));
  // dibulatkan ke bawah untuk gambar tinggi dan ke atas untuk gambar lebar, supaya tidak keluar dari rentang
  const height = ratio < 1 ? Math.floor(FEED_WIDTH / ratio) : Math.ceil(FEED_WIDTH / ratio);
  return { width: FEED_WIDTH, height };
};

const padded = async (image: Sharp, { width, height }: Canvas): Promise<Sharp> => {
  const { data, info } = await image.resize(width, height, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
  const left = Math.floor((width - info.width) / 2);
  const top = Math.floor((height - info.height) / 2);
  const background = await sharp(data)
    .extend({ left, top, right: width - info.width - left, bottom: height - info.height - top, extendWith: 'copy' })
    .toBuffer();
  return sharp(background).blur(PADDING_BLUR).composite([{ input: data, left, top }]);
};

/** Gambar utuh di kanvas; sisa kanvas meneruskan warna tepinya (diblur), supaya sambungannya tidak terlihat. Hasilnya JPEG */
export const fitToCanvas = async (image: Buffer, canvas: Canvas): Promise<Buffer> => {
  const { width, height } = canvas;
  const target = width / height;
  const upright = () => sharp(image).autoOrient().flatten({ background: '#ffffff' });
  const sameRatio = Math.abs((await ratioOf(image)) - target) / target <= SAME_RATIO_TOLERANCE;

  const fitted = sameRatio ? upright().resize(width, height, { fit: 'cover' }) : await padded(upright(), canvas);
  return fitted.jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer();
};
