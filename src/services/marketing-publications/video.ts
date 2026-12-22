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
 *   - assembleVideo: klip adegan AI dipotong, disambung, & diberi teks layar menjadi satu video vertikal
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

// jeda sesudah suara terakhir supaya ucapan tidak terasa terpotong
const SPEECH_TAIL_SEC = 0.35;
// transisi antar-adegan: gambar & suara adegan berikutnya memudar masuk selama ini (tidak ada potongan kasar)
const TRANSITION_SEC = 0.4;
// backsound di bawah suara klip; saat ada ucapan volumenya diturunkan lagi (ducking)
const MUSIC_VOLUME = 0.25;
const MUSIC_FADE_IN_SEC = 1;
const MUSIC_FADE_OUT_SEC = 2.5;
// tingkat backsound per adegan (dari storyboard, bisa diubah pemilik); pindah tingkat dibuat bertahap di awal adegan
const MUSIC_LEVEL_GAIN = { full: 1, soft: 0.5, none: 0 } as const;
const MUSIC_RAMP_SEC = 0.8;

/**
 * Detik terakhir klip yang masih bersuara (ucapan, musik): sesudahnya hanya sunyi sampai klip habis. Klip tanpa
 * sunyi di akhir = suaranya sampai akhir klip.
 */
const soundEndOf = async (file: string, duration: number): Promise<number> => {
  const { stderr } = await run(ffmpeg(), ['-hide_banner', '-i', file, '-af', 'silencedetect=noise=-32dB:d=0.3', '-vn', '-f', 'null', '-'], {
    timeout: 60000,
  });
  const starts = [...stderr.matchAll(/silence_start: ([0-9.]+)/g)].map((match) => Number(match[1]));
  const ends = [...stderr.matchAll(/silence_end: ([0-9.]+)/g)].map((match) => Number(match[1]));
  const lastStart = starts[starts.length - 1];
  // sunyi terakhir belum berakhir (tidak ada silence_end) atau berakhir di ujung klip: suara selesai di lastStart
  const trailingSilence = lastStart !== undefined && (ends.length < starts.length || (ends[ends.length - 1] ?? 0) >= duration - 0.1);
  return trailingSilence ? lastStart : duration;
};

// font teks layar: OVERLAY_FONT_PATH, lalu font tebal umum di server Linux
const FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
];
const OVERLAY_LINE_CHARS = 22; // perkiraan huruf per baris di lebar 1080 dengan ukuran font di bawah

const overlayFont = async (): Promise<string | null> => {
  for (const font of [process.env.OVERLAY_FONT_PATH?.trim(), ...FONT_CANDIDATES].filter((value): value is string => Boolean(value))) {
    try {
      await fs.access(font);
      return font;
    } catch {
      // coba font berikutnya
    }
  }
  return null;
};

// teks layar dipecah per kata menjadi beberapa baris (drawtext tidak membungkus teks sendiri)
const wrapText = (text: string): string => {
  const lines: string[] = [];
  for (const word of text.trim().split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && (last + ' ' + word).length <= OVERLAY_LINE_CHARS) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines.join('\n');
};

/** Satu adegan yang disambung: klip Veo, durasinya di video akhir, teks layarnya (opsional), dan tingkat backsound-nya */
export interface VideoScene {
  clip: Buffer;
  duration: number;
  text: string | null;
  music?: keyof typeof MUSIC_LEVEL_GAIN; // bawaan soft
}

// volume backsound sepanjang waktu (ekspresi ffmpeg): tingkat adegan pertama, lalu naik/turun bertahap di awal adegan berikutnya
const musicLevelExpression = (scenes: VideoScene[], starts: number[]): string => {
  const gains = scenes.map((scene) => MUSIC_LEVEL_GAIN[scene.music ?? 'soft']);
  const steps = gains
    .map((gain, index) => (index === 0 || gain === gains[index - 1] ? null : `${(gain - gains[index - 1]!).toFixed(2)}*clip((t-${starts[index]!.toFixed(3)})/${MUSIC_RAMP_SEC},0,1)`))
    .filter((step): step is string => step !== null);
  return [gains[0]!.toFixed(2), ...steps].join('+');
};

/**
 * Klip adegan → satu MP4 vertikal 1080x1920: setiap klip dipotong ke durasi adegannya tanpa memotong ucapan, ditaruh utuh di kanvas
 * (sisa kanvas: latar blur), disamakan 30 fps, lalu disambung dengan transisi memudar. Klip tanpa suara diberi suara senyap.
 * Bila withOverlay, teks layar tiap adegan ditempel di rentang waktunya (teks dari backend, bukan digambar AI).
 * Bila ada music, backsound itu diulang sepanjang video, memudar di awal & akhir, dan mengecil saat ada ucapan.
 */
export const assembleVideo = async (scenes: VideoScene[], withOverlay: boolean, music?: Buffer | null): Promise<Buffer> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'luma-clips-'));
  try {
    const files: string[] = [];
    for (const [index, scene] of scenes.entries()) {
      const file = path.join(dir, `klip-${index}.mp4`);
      await fs.writeFile(file, scene.clip);
      files.push(file);
    }
    const probes = await Promise.all(files.map(probeClip));

    const args: string[] = ['-y'];
    for (const file of files) args.push('-i', file);
    // suara senyap untuk klip tanpa audio, sepanjang adegannya
    const silentInput = new Map<number, number>();
    probes.forEach((probe, index) => {
      if (probe.hasAudio) return;
      silentInput.set(index, files.length + silentInput.size);
      args.push('-f', 'lavfi', '-t', String(scenes[index]!.duration), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    });

    // potongan tiap adegan: sepanjang durasinya, tetapi tidak pernah memotong ucapan (dipanjangkan sampai suara terakhir
    // + jeda pendek, maksimal sepanjang klipnya), jadi durasi akhir video bisa sedikit lebih panjang dari pilihan
    const soundEnds = await Promise.all(files.map((file, index) => (probes[index]!.hasAudio ? soundEndOf(file, probes[index]!.duration) : Promise.resolve(0))));

    const parts: string[] = [];
    scenes.forEach((scene, index) => {
      // adegan yang disusul transisi dipanjangkan sepanjang transisinya, supaya ucapan selesai sebelum mulai memudar
      const transition = index < scenes.length - 1 ? TRANSITION_SEC : 0;
      const duration = Math.min(probes[index]!.duration, Math.max(scene.duration, soundEnds[index]! + SPEECH_TAIL_SEC + transition));
      parts.push(
        `[${index}:v]trim=0:${duration},setpts=PTS-STARTPTS,split=2[bg${index}][fg${index}]`,
        `[bg${index}]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,crop=${WIDTH}:${HEIGHT},boxblur=40:2,eq=brightness=-0.08[blur${index}]`,
        `[fg${index}]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease[front${index}]`,
        `[blur${index}][front${index}]overlay=(W-w)/2:(H-h)/2,setsar=1,fps=${FPS},format=yuv420p,settb=AVTB[v${index}]`,
        `[${silentInput.get(index) ?? index}:a]atrim=0:${duration},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo[a${index}]`
      );
      scene.duration = duration;
    });

    // sambung dengan transisi memudar: adegan berikutnya mulai TRANSITION_SEC sebelum adegan sebelumnya habis
    const starts = [0];
    let videoLabel = '[v0]';
    let audioLabel = '[a0]';
    for (let index = 1; index < scenes.length; index += 1) {
      const start = starts[index - 1]! + scenes[index - 1]!.duration - TRANSITION_SEC;
      starts.push(start);
      parts.push(
        `${videoLabel}[v${index}]xfade=transition=fade:duration=${TRANSITION_SEC}:offset=${start.toFixed(3)}[vx${index}]`,
        `${audioLabel}[a${index}]acrossfade=d=${TRANSITION_SEC}[ax${index}]`
      );
      videoLabel = `[vx${index}]`;
      audioLabel = `[ax${index}]`;
    }
    const total = starts[starts.length - 1]! + scenes[scenes.length - 1]!.duration;

    // teks layar per adegan, muncul hanya di rentang waktu adegannya
    const font = withOverlay ? await overlayFont() : null;
    if (font) {
      const texts: string[] = [];
      for (const [index, scene] of scenes.entries()) {
        const start = starts[index]!;
        const end = starts[index + 1] ?? total;
        if (scene.text?.trim()) {
          const textFile = path.join(dir, `teks-${index}.txt`);
          await fs.writeFile(textFile, wrapText(scene.text));
          texts.push(
            `drawtext=fontfile=${font}:textfile=${textFile}:fontsize=62:fontcolor=white:line_spacing=14:box=1:boxcolor=black@0.45:boxborderw=26:` +
              `x=(w-text_w)/2:y=h*0.13:enable='between(t,${start.toFixed(2)},${end.toFixed(2)})'`
          );
        }
      }
      if (texts.length > 0) {
        parts.push(`${videoLabel}${texts.join(',')}[v]`);
        videoLabel = '[v]';
      }
    }

    // backsound diulang sepanjang video, mengikuti tingkat tiap adegan; suara klip menjadi pemicu ducking (sidechain)
    // supaya ucapan tetap jelas. Semua adegan "none" = tanpa backsound
    if (music && music.length > 0 && scenes.some((scene) => (scene.music ?? 'soft') !== 'none')) {
      const musicFile = path.join(dir, 'backsound');
      await fs.writeFile(musicFile, music);
      const musicInput = files.length + silentInput.size;
      args.push('-stream_loop', '-1', '-i', musicFile);
      parts.push(
        `${audioLabel}asplit=2[voice][key]`,
        // loudnorm dulu: keras-pelan musik dari sumber mana pun disamakan sebelum dikecilkan
        `[${musicInput}:a]atrim=0:${total.toFixed(3)},asetpts=PTS-STARTPTS,loudnorm=I=-16:TP=-1.5,aresample=44100,aformat=channel_layouts=stereo,volume=${MUSIC_VOLUME},` +
          `volume='${musicLevelExpression(scenes, starts)}':eval=frame,` +
          `afade=t=in:d=${MUSIC_FADE_IN_SEC},afade=t=out:st=${Math.max(0, total - MUSIC_FADE_OUT_SEC).toFixed(2)}:d=${MUSIC_FADE_OUT_SEC}[music]`,
        '[music][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=500[ducked]',
        '[voice][ducked]amix=inputs=2:duration=first:normalize=0[mixed]'
      );
      audioLabel = '[mixed]';
    }

    const output = path.join(dir, 'video.mp4');
    args.push(
      '-filter_complex', parts.join(';'),
      '-map', videoLabel,
      '-map', audioLabel,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '21',
      '-c:a', 'aac',
      '-movflags', '+faststart',
      output
    );
    await run(ffmpeg(), args, { timeout: CONVERT_TIMEOUT_MS * 4 });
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
