import { execFile } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { AppError } from '../../utils/app-error';

const run = promisify(execFile);

const ffmpeg = () => process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
const ffprobe = () => process.env.FFPROBE_PATH?.trim() || 'ffprobe';

/**
 * Pengolahan video dengan ffmpeg (FFMPEG_PATH / FFPROBE_PATH, bawaan "ffmpeg" / "ffprobe"):
 *   - imageToVideo: gambar konten → video untuk TikTok (Content Posting API hanya menerima video lewat upload file)
 *   - joinVideoClips: klip video AI disambung menjadi satu video vertikal
 *   - videoThumbnail: frame pratinjau video
 *
 * Gambar konten → video MP4 vertikal untuk TikTok: Content Posting API hanya menerima video lewat upload file
 * (posting foto butuh domain terverifikasi). Gambar ditaruh utuh di kanvas 1080x1920 (sisa kanvas: latar blur) dengan zoom halus,
 * plus audio senyap supaya diterima pemutar TikTok. Butuh ffmpeg terpasang di server (FFMPEG_PATH, bawaan "ffmpeg").
 */

const WIDTH = 1080;
const HEIGHT = 1920;
const DURATION_SEC = 6;
const FPS = 30;
const CONVERT_TIMEOUT_MS = 120000;

export const imageToVideo = async (image: Buffer): Promise<Buffer> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'luma-video-'));
  const input = path.join(dir, 'gambar');
  const output = path.join(dir, 'video.mp4');
  const frames = DURATION_SEC * FPS;

  // gambar utuh di tengah, sisa kanvas diisi versi blur gambar itu (bukan bar hitam); kanvas 2x lalu
  // zoompan ke ukuran akhir supaya gerak zoom tetap halus
  const filter = [
    '[0:v]split=2[bg][fg]',
    `[bg]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},boxblur=40:2,eq=brightness=-0.08[blur]`,
    `[fg]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease[front]`,
    `[blur][front]overlay=(W-w)/2:(H-h)/2,setsar=1,scale=${WIDTH * 2}:${HEIGHT * 2},` +
      `zoompan=z='min(zoom+0.0005,1.06)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${WIDTH}x${HEIGHT}:fps=${FPS},format=yuv420p[v]`,
  ].join(';');

  try {
    await fs.writeFile(input, image);
    await run(
      ffmpeg(),
      [
        '-y',
        '-loop', '1',
        '-i', input,
        '-f', 'lavfi',
        '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-filter_complex', filter,
        '-map', '[v]',
        '-map', '1:a',
        '-t', String(DURATION_SEC),
        '-r', String(FPS),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '20',
        '-c:a', 'aac',
        '-shortest',
        '-movflags', '+faststart',
        output,
      ],
      { timeout: CONVERT_TIMEOUT_MS }
    );
    return await fs.readFile(output);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new AppError('ffmpeg belum terpasang di server, video TikTok tidak bisa dibuat', 500);
    throw new AppError(`Gambar gagal diubah menjadi video: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`, 500);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
};

// error ffmpeg/ffprobe jadi pesan yang bisa dibaca pemilik bisnis
const mediaError = (err: unknown, action: string): AppError => {
  if ((err as NodeJS.ErrnoException).code === 'ENOENT') return new AppError('ffmpeg belum terpasang di server, video tidak bisa diproses', 500);
  return new AppError(`${action}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`, 500);
};

const probeClip = async (file: string): Promise<{ duration: number; hasAudio: boolean }> => {
  const { stdout } = await run(ffprobe(), ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', file]);
  const info = JSON.parse(stdout) as { format?: { duration?: string }; streams?: { codec_type?: string }[] };
  return { duration: Number(info.format?.duration) || 8, hasAudio: (info.streams ?? []).some((stream) => stream.codec_type === 'audio') };
};

/**
 * Klip video AI → satu MP4 vertikal 1080x1920: setiap klip ditaruh utuh di kanvas (sisa kanvas: latar blur),
 * disamakan 30 fps, lalu disambung berurutan. Klip tanpa suara diberi suara senyap supaya sambungannya rapi.
 */
export const joinVideoClips = async (clips: Buffer[]): Promise<Buffer> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'luma-clips-'));
  try {
    const files: string[] = [];
    for (const [index, clip] of clips.entries()) {
      const file = path.join(dir, `klip-${index}.mp4`);
      await fs.writeFile(file, clip);
      files.push(file);
    }
    const probes = await Promise.all(files.map(probeClip));

    const args: string[] = ['-y'];
    for (const file of files) args.push('-i', file);
    // suara senyap untuk klip tanpa audio, sepanjang klipnya
    const silentInput = new Map<number, number>();
    probes.forEach((probe, index) => {
      if (probe.hasAudio) return;
      silentInput.set(index, files.length + silentInput.size);
      args.push('-f', 'lavfi', '-t', String(probe.duration), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    });

    const parts: string[] = [];
    const joined: string[] = [];
    files.forEach((_, index) => {
      parts.push(
        `[${index}:v]split=2[bg${index}][fg${index}]`,
        `[bg${index}]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},boxblur=40:2,eq=brightness=-0.08[blur${index}]`,
        `[fg${index}]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease[front${index}]`,
        `[blur${index}][front${index}]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=${FPS},format=yuv420p[v${index}]`,
        `[${silentInput.get(index) ?? index}:a]aresample=44100,aformat=channel_layouts=stereo[a${index}]`
      );
      joined.push(`[v${index}][a${index}]`);
    });
    parts.push(`${joined.join('')}concat=n=${files.length}:v=1:a=1[v][a]`);

    const output = path.join(dir, 'video.mp4');
    args.push(
      '-filter_complex', parts.join(';'),
      '-map', '[v]',
      '-map', '[a]',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '21',
      '-c:a', 'aac',
      '-movflags', '+faststart',
      output
    );
    await run(ffmpeg(), args, { timeout: CONVERT_TIMEOUT_MS * 2 });
    return await fs.readFile(output);
  } catch (err) {
    throw mediaError(err, 'Klip video gagal disambung');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
};

/** Frame pratinjau (JPEG) dari detik pertama video, untuk kartu konten */
export const videoThumbnail = async (video: Buffer): Promise<Buffer> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'luma-thumb-'));
  try {
    const input = path.join(dir, 'video.mp4');
    const output = path.join(dir, 'pratinjau.jpg');
    await fs.writeFile(input, video);
    await run(ffmpeg(), ['-y', '-ss', '1', '-i', input, '-frames:v', '1', '-q:v', '3', output], { timeout: 60000 });
    return await fs.readFile(output);
  } catch (err) {
    throw mediaError(err, 'Pratinjau video gagal dibuat');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
};
