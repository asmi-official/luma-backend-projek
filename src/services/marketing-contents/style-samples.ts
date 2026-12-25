import type { InputImage } from '../../clients/middleware-ai';

/**
 * Contoh Gaya di brief: poster brand sendiri yang ditiru gayanya supaya semua konten terlihat satu seri. Berbeda dari
 * referensi Pustaka Aset (bisa milik brand lain, hanya dibaca model chat), contoh ini ikut dikirim ke pembuat gambar.
 */

export const STYLE_SAMPLE_INSTRUCTIONS =
  "BRAND STYLE SAMPLES: the attached samples are earlier posts of this same brand, and the new image must look like part of the same series. In image_prompt, describe concretely what they share and ask for it again: background treatment, typography (weight, size, casing, placement), the way objects and characters are illustrated, decorative shapes, cards, margins and empty space. The samples win over any other layout advice. The message, the wording and the main object are new: never reuse the samples' text, numbers or dates. The image generator receives the same samples.";

/** Keterangan lampiran untuk pembuat gambar; before = jumlah lampiran sebelum contoh gaya (foto produk dan logo) */
export const styleSampleNote = (samples: InputImage[], before: number): string | null => {
  if (samples.length === 0) return null;
  const which = samples.length === 1 ? 'one attached image is an earlier post' : `${samples.length} attached images are earlier posts`;
  return `${before > 0 ? `After the ${before === 1 ? 'first file' : `first ${before} files`}, the next ` : 'The first '}${which} of this brand. Make the new image look like part of the same series: same background treatment, typography, illustration style, decorative shapes and margins. Do not copy their text, numbers, main object or exact layout.`;
};
